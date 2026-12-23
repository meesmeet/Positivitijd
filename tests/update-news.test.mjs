import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";

import {
  CATEGORIES,
  SOURCES,
  buildArticles,
  buildUserPrompt,
  cleanText,
  normalizeCategory,
  normalizeSummary,
  normalizeUrl,
  parseAiSelection,
  parseFeed,
  requestAiText,
  resolveAiConfig,
  runUpdate
} from "../scripts/update-news.mjs";

const NOW = new Date("2026-12-23T18:00:00+01:00");
const SOURCE_KEYS = SOURCES.map((source) => source.key);

const FEED_SPECS = {
  nos: {
    name: "NOS",
    host: "nos.nl",
    path: (index) => `/artikel/${1001 + index}-goed-verhaal-${index + 1}`,
    hasDescription: true
  },
  trouw: {
    name: "Trouw",
    host: "www.trouw.nl",
    path: (index) => `/binnenland/goed-verhaal-${index + 1}~b100000${index}/`,
    hasDescription: false
  },
  volkskrant: {
    name: "de Volkskrant",
    host: "www.volkskrant.nl",
    path: (index) => `/mensen/goed-verhaal-${index + 1}~be00000${index}`,
    hasDescription: false
  },
  rtlnieuws: {
    name: "RTL Nieuws",
    host: "www.rtl.nl",
    path: (index) => `/nieuws/gezondheid/artikel/${3001 + index}/goed-verhaal-${index + 1}`,
    hasDescription: true
  },
  nrc: {
    name: "NRC",
    host: "www.nrc.nl",
    path: (index) => `/nieuws/2026/12/23/goed-verhaal-${index + 1}-a494400${index}`,
    hasDescription: true
  },
  ad: {
    name: "AD",
    host: "www.ad.nl",
    path: (index) => `/binnenland/goed-verhaal-${index + 1}~a100000${index}/`,
    hasDescription: true
  },
  nu: {
    name: "NU.nl",
    host: "www.nu.nl",
    path: (index) => `/binnenland/${4001 + index}/goed-verhaal-${index + 1}.html`,
    hasDescription: true
  }
};

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildFeedXml(key) {
  const spec = FEED_SPECS[key];
  const sourceIndex = SOURCE_KEYS.indexOf(key);

  const items = Array.from({ length: 4 }, (_, itemIndex) => {
    const minutesAgo = itemIndex * 60 + sourceIndex * 8;
    const published = new Date(NOW.getTime() - minutesAgo * 60000).toUTCString();
    const title = `${spec.name}: mooie vooruitgang bij project ${itemIndex + 1}`;
    const link = `https://${spec.host}${spec.path(itemIndex)}`;
    const description = spec.hasDescription
      ? `Een korte omschrijving van het goede nieuwsproject ${itemIndex + 1} bij ${spec.name}.`
      : "";

    return [
      "<item>",
      `<title><![CDATA[${title}]]></title>`,
      `<link>${escapeXml(link)}</link>`,
      `<description>${escapeXml(description)}</description>`,
      `<pubDate>${published}</pubDate>`,
      `<guid isPermaLink="false">${escapeXml(link)}</guid>`,
      "</item>"
    ].join("");
  }).join("");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0"><channel>',
    `<title>${escapeXml(spec.name)}</title>`,
    `<link>https://${spec.host}</link>`,
    "<description>Testfeed</description>",
    items,
    "</channel></rss>"
  ].join("");
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let raw = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => resolve(raw));
    request.on("error", reject);
  });
}

async function startServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();

  return {
    url: `http://127.0.0.1:${port}`,
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections?.();
      });
    }
  };
}

function selectionFromPrompt(body, count) {
  const userMessage = body.messages.find((message) => message.role === "user").content;
  const marker = "Kandidaten:\n";
  const candidates = JSON.parse(userMessage.slice(userMessage.indexOf(marker) + marker.length));

  return {
    articles: candidates.slice(0, count).map((candidate, index) => ({
      id: candidate.id,
      category: CATEGORIES[index % CATEGORIES.length],
      summary: `Dit is een eigen, korte samenvatting van kandidaat ${candidate.id} voor de test.`,
      keywords: ["test", "nieuws", `onderwerp ${index + 1}`]
    }))
  };
}

async function startMockWorld({ aiHandler } = {}) {
  const aiRequests = [];
  const feedRequests = [];

  const feedServer = await startServer((request, response) => {
    feedRequests.push(request.url);
    const key = request.url.startsWith("/feed/") ? request.url.slice("/feed/".length) : "";
    if (!(key in FEED_SPECS)) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Onbekende testfeed");
      return;
    }
    response.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
    response.end(buildFeedXml(key));
  });

  const aiServer = await startServer(async (request, response) => {
    const raw = await readBody(request);
    const body = JSON.parse(raw);
    aiRequests.push(body);

    try {
      const result = await aiHandler({ body, requestIndex: aiRequests.length - 1 });
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
    } catch (error) {
      response.writeHead(error.status || 500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: error.message } }));
    }
  });

  const overrides = Object.fromEntries(
    SOURCE_KEYS.map((key) => [key, `${feedServer.url}/feed/${key}`])
  );

  return {
    aiRequests,
    feedRequests,
    env: {
      AI_API_KEY: "test-sleutel",
      AI_PROVIDER: "openai",
      AI_MODEL: "test-model",
      AI_BASE_URL: aiServer.url,
      NEWS_FEED_OVERRIDES: JSON.stringify(overrides)
    },
    async close() {
      await Promise.all([feedServer.close(), aiServer.close()]);
    }
  };
}

function readWindowData(source) {
  const sandbox = { window: {} };
  new Function("window", source)(sandbox.window);
  return sandbox.window;
}

/* ----------------------------------------------------------------------------
   Losse bouwstenen
   -------------------------------------------------------------------------- */

test("parseFeed leest CDATA, entities, datums en verwijdert tracking-parameters", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel><title>Test</title>
      <item>
        <title><![CDATA[Goed nieuws: zon & zee]]></title>
        <link>https://nos.nl/artikel/123-mooi-verhaal?utm_source=rss&amp;utm_medium=feed&amp;id=7#top</link>
        <description><![CDATA[<p>Een &amp; ander verhaal met <strong>nadruk</strong>.</p>]]></description>
        <pubDate>Wed, 23 Dec 2026 10:00:00 +0100</pubDate>
        <category>Binnenland</category>
      </item>
    </channel></rss>`;

  const items = parseFeed(xml, SOURCES[0]);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Goed nieuws: zon & zee");
  assert.equal(items[0].url, "https://nos.nl/artikel/123-mooi-verhaal?id=7");
  assert.equal(items[0].description, "Een & ander verhaal met nadruk.");
  assert.equal(items[0].section, "Binnenland");
  assert.equal(items[0].publishedAt.toISOString(), "2026-12-23T09:00:00.000Z");
});

test("tekst-, URL- en categorienormalisatie vangen veelvoorkomende AI-afwijkingen op", () => {
  assert.equal(cleanText("<p>Hallo&nbsp;wereld &amp; collega&#39;s</p>"), "Hallo wereld & collega's");
  assert.equal(normalizeUrl("https://nos.nl/artikel/1?utm_source=x&id=2#top"), "https://nos.nl/artikel/1?id=2");

  assert.deepEqual(normalizeCategory("Gezondheid & wetenschap"), {
    category: "Gezondheid & wetenschap",
    mapped: true
  });
  assert.deepEqual(normalizeCategory("Gezondheid en wetenschap"), {
    category: "Gezondheid & wetenschap",
    mapped: false
  });
  assert.deepEqual(normalizeCategory("Binnenland"), { category: "Samenleving", mapped: false });
  assert.deepEqual(normalizeCategory("Onbekend", "Chimpansee krijgt een pacemaker"), {
    category: "Dieren",
    mapped: false
  });
  assert.deepEqual(normalizeCategory("", "Nieuwe zonnepanelen op alle daken"), {
    category: "Natuur & klimaat",
    mapped: false
  });

  const candidate = { title: "Chimpansee krijgt pacemaker in ziekenhuis" };
  assert.equal(normalizeSummary("Te kort.", candidate), "");
  assert.equal(normalizeSummary(candidate.title, candidate), "");
  assert.equal(
    normalizeSummary("Een chimpansee heeft met succes een pacemaker gekregen.", candidate),
    "Een chimpansee heeft met succes een pacemaker gekregen."
  );
});

test("parseAiSelection accepteert codeblokken en verschillende omhulsels", () => {
  assert.deepEqual(parseAiSelection('```json\n{"articles":[{"id":"c1"}]}\n```'), [{ id: "c1" }]);
  assert.deepEqual(parseAiSelection('{"verhalen":[{"id":"c2"},]}'), [{ id: "c2" }]);
  assert.deepEqual(parseAiSelection('[{"id":"c3"}]'), [{ id: "c3" }]);
  assert.deepEqual(
    parseAiSelection('Hier is de selectie [ter info]: {"articles":[{"id":"c4"}]}'),
    [{ id: "c4" }]
  );
  assert.throws(() => parseAiSelection('{"niets":[]}'), /geen lijst/);
  assert.throws(() => parseAiSelection("geen json"), /geen geldige JSON/);
});

test("AI-configuratie kiest een provider en weigert een ontbrekende sleutel", () => {
  assert.throws(() => resolveAiConfig({}), /AI_API_KEY ontbreekt/);
  assert.deepEqual(resolveAiConfig({ AI_API_KEY: "x", AI_MODEL: "claude-3-5-haiku-latest" }), {
    provider: "anthropic",
    apiKey: "x",
    model: "claude-3-5-haiku-latest",
    baseUrl: ""
  });
  assert.equal(
    resolveAiConfig({ AI_API_KEY: "x", AI_PROVIDER: "DeepSeek", AI_MODEL: "deepseek-chat" }).provider,
    "deepseek"
  );
  assert.throws(
    () => resolveAiConfig({ AI_API_KEY: "x", AI_PROVIDER: "onbekend" }),
    /Onbekende AI_PROVIDER/
  );
});

test("requestAiText gebruikt de Gemini generateContent-API met het gekozen model", async () => {
  let capturedPath = "";
  let capturedBody = null;
  const server = await startServer(async (request, response) => {
    capturedPath = request.url;
    capturedBody = JSON.parse(await readBody(request));
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"articles":[{"id":"c1"}]}' }] } }]
      })
    );
  });

  try {
    const text = await requestAiText(
      {
        provider: "gemini",
        apiKey: "gem-sleutel",
        model: "gemini-3.8-flash",
        baseUrl: server.url
      },
      { system: "Systeemopdracht", user: "Gebruikersopdracht" }
    );

    assert.equal(text, '{"articles":[{"id":"c1"}]}');
    assert.equal(capturedPath, "/models/gemini-3.8-flash:generateContent?key=gem-sleutel");
    assert.deepEqual(capturedBody.system_instruction, { parts: [{ text: "Systeemopdracht" }] });
    assert.deepEqual(capturedBody.contents, [{ role: "user", parts: [{ text: "Gebruikersopdracht" }] }]);
    assert.equal(capturedBody.generationConfig.responseMimeType, "application/json");
    assert.equal(capturedBody.generationConfig.maxOutputTokens, 16384);
  } finally {
    await server.close();
  }
});

test("buildUserPrompt noemt het ingestelde terugkijkvenster", () => {
  const prompt = buildUserPrompt(
    [
      {
        candidateId: "c1",
        sourceName: "NOS",
        dateIso: "2026-12-23",
        title: "Goed verhaal",
        snippet: "Korte omschrijving",
        section: "Binnenland"
      }
    ],
    { maxArticles: 12, now: NOW, maxAgeHours: 72 }
  );
  assert.match(prompt, /afgelopen 72 uur/);
  assert.match(prompt, /maximaal 12 verhalen/);
  assert.match(prompt, /"id":"c1"/);
});

test("buildArticles slaat een verhaal over als de definitieve URL al in de geschiedenis staat", async () => {
  const candidate = {
    candidateId: "c1",
    title: "Chimpansee krijgt pacemaker in ziekenhuis",
    url: "https://nos.nl/l/2644637",
    sourceKey: "nos",
    sourceName: "NOS",
    dateIso: "2026-12-23",
    snippet: "",
    section: "Dieren"
  };
  const canonical = "https://nos.nl/artikel/2644637-chimpansee-krijgt-pacemaker";
  const selection = [
    {
      id: "c1",
      category: "Dieren",
      summary: "Een chimpansee heeft met succes een pacemaker gekregen.",
      keywords: ["chimpansee", "pacemaker", "dier"]
    }
  ];
  const candidateById = new Map([["c1", candidate]]);

  const withoutHistory = await buildArticles(selection, candidateById, {
    excludeUrls: new Set(),
    resolveUrl: async () => canonical
  });
  assert.equal(withoutHistory.articles.length, 1);
  assert.equal(withoutHistory.articles[0].url, canonical);

  const withHistory = await buildArticles(selection, candidateById, {
    excludeUrls: new Set([canonical]),
    resolveUrl: async () => canonical
  });
  assert.equal(withHistory.articles.length, 0);
  assert.match(withHistory.warnings.join(" "), /al eerder gekozen/);
});

/* ----------------------------------------------------------------------------
   Volledige update met nagebootste feeds en AI-server
   -------------------------------------------------------------------------- */

test("runUpdate schrijft data.js en geschiedenis, eert dry-run en herhaalt geen eerder verhaal", async () => {
  const world = await startMockWorld({
    aiHandler: ({ body }) => selectionFromPrompt(body, 12)
  });
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "positivitijd-test-"));
  const dataFile = path.join(tempDir, "data.js");
  const historyFile = path.join(tempDir, "history.json");
  const originalData = "/* bestaande selectie */\nwindow.NEWS_ARTICLES = [];\n";

  try {
    await writeFile(dataFile, originalData, "utf8");

    const dryRun = await runUpdate({
      env: world.env,
      dryRun: true,
      now: NOW,
      logger: () => {},
      dataFile,
      historyFile
    });
    assert.equal(dryRun.articles.length, 12);
    assert.equal(await readFile(dataFile, "utf8"), originalData);
    await assert.rejects(access(historyFile), { code: "ENOENT" });

    const first = await runUpdate({
      env: world.env,
      dryRun: false,
      now: NOW,
      logger: () => {},
      dataFile,
      historyFile
    });
    assert.equal(first.articles.length, 12);
    assert.equal(first.meta.updatedAt, "2026-12-23");
    assert.equal(first.meta.articleCount, 12);

    const written = readWindowData(await readFile(dataFile, "utf8"));
    assert.deepEqual(written.NEWS_META, first.meta);
    assert.equal(written.NEWS_SOURCES.length, SOURCES.length);
    assert.equal(written.NEWS_ARTICLES.length, 12);
    for (const article of written.NEWS_ARTICLES) {
      assert.match(article.url, /^https:\/\//);
      assert.ok(CATEGORIES.includes(article.category));
      assert.ok(article.summary.length > 25);
      assert.ok(article.keywords.length >= 3);
    }

    const firstHistory = JSON.parse(await readFile(historyFile, "utf8"));
    assert.equal(firstHistory.lookbackDays, 8);
    assert.equal(Object.keys(firstHistory.used).length, 12);

    const second = await runUpdate({
      env: world.env,
      dryRun: false,
      now: NOW,
      logger: () => {},
      dataFile,
      historyFile
    });
    assert.equal(second.articles.length, 12);

    const firstSource = new Set(first.articles.map((article) => article.url));
    for (const article of second.articles) {
      assert.equal(firstSource.has(article.url), false, `Dubbel verhaal: ${article.url}`);
    }

    const secondHistory = JSON.parse(await readFile(historyFile, "utf8"));
    assert.equal(Object.keys(secondHistory.used).length, 24);

    // De tweede ronde kreeg alleen de twaalf nog ongebruikte kandidaten te zien.
    const secondPrompt = world.aiRequests.at(-1).messages.find((message) => message.role === "user").content;
    for (const url of firstSource) {
      assert.equal(secondPrompt.includes(url), false);
    }
    assert.equal(world.aiRequests.length, 3);
    assert.equal(world.aiRequests[0].model, "test-model");
    assert.equal(world.aiRequests[0].response_format.type, "json_object");
  } finally {
    await world.close();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("runUpdate laat de bestaande selectie staan als de AI-aanroep mislukt", async () => {
  const world = await startMockWorld({
    aiHandler: () => {
      throw Object.assign(new Error("Ongeldige API-sleutel"), { status: 401 });
    }
  });
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "positivitijd-test-"));
  const dataFile = path.join(tempDir, "data.js");
  const historyFile = path.join(tempDir, "history.json");
  const originalData = "/* bestaande selectie */\nwindow.NEWS_ARTICLES = [];\n";
  const originalHistory = '{"used":{"https://nos.nl/artikel/bestaand":"2026-12-20"}}\n';

  try {
    await writeFile(dataFile, originalData, "utf8");
    await writeFile(historyFile, originalHistory, "utf8");

    await assert.rejects(
      runUpdate({
        env: world.env,
        now: NOW,
        logger: () => {},
        dataFile,
        historyFile
      }),
      /HTTP 401/
    );

    assert.equal(await readFile(dataFile, "utf8"), originalData);
    assert.equal(await readFile(historyFile, "utf8"), originalHistory);
    assert.equal(world.aiRequests.length, 1);
  } finally {
    await world.close();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("runUpdate roept de AI niet aan als er te weinig feeds bereikbaar zijn", async () => {
  const world = await startMockWorld({
    aiHandler: ({ body }) => selectionFromPrompt(body, 12)
  });
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "positivitijd-test-"));
  const dataFile = path.join(tempDir, "data.js");
  const historyFile = path.join(tempDir, "history.json");
  const originalData = "/* bestaande selectie */\nwindow.NEWS_ARTICLES = [];\n";

  try {
    await writeFile(dataFile, originalData, "utf8");
    const env = {
      ...world.env,
      NEWS_FEED_OVERRIDES: JSON.stringify(
        Object.fromEntries(SOURCE_KEYS.map((key) => [key, "http://127.0.0.1:1/feed"]))
      )
    };

    await assert.rejects(
      runUpdate({ env, now: NOW, logger: () => {}, dataFile, historyFile }),
      /Te weinig feeds bereikbaar/
    );
    assert.equal(world.aiRequests.length, 0);
    assert.equal(await readFile(dataFile, "utf8"), originalData);
    await assert.rejects(access(historyFile), { code: "ENOENT" });
  } finally {
    await world.close();
    await rm(tempDir, { recursive: true, force: true });
  }
});
