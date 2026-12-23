#!/usr/bin/env node
/*
 * Positivitijd — dagelijkse nieuwsupdate
 * ----------------------------------------------------------------------------
 * Haalt de nieuwsfeeds van de vertrouwde bronnen op, laat een AI-model daaruit
 * een positieve, gevarieerde selectie maken met eigen korte samenvattingen en
 * schrijft het resultaat naar data.js. De dagelijkse geschiedenis van gebruikte
 * artikelen staat in automation/history.json, zodat verhalen niet steeds
 * opnieuw worden gekozen.
 *
 * Gebruik:
 *   node scripts/update-news.mjs             -> werkt data.js en history bij
 *   node scripts/update-news.mjs --dry-run   -> laat zien wat er gekozen werd
 *
 * Verplichte omgevingsvariabele:
 *   AI_API_KEY          API-sleutel van de AI-aanbieder
 * Optioneel:
 *   AI_PROVIDER         openai | anthropic | deepseek | gemini | openrouter
 *   AI_MODEL            modelnaam die je API-sleutel ondersteunt
 *   AI_BASE_URL         afwijkend API-adres (voor proxies of tests)
 *   MAX_ARTICLES        maximaal aantal verhalen (standaard 14)
 *   MIN_ARTICLES        minimaal aantal verhalen voordat de update doorgaat (6)
 *   MAX_AGE_HOURS       hoeveel uur terug de feeds worden bekeken (48)
 *   HISTORY_DAYS        hoeveel dagen eerder gekozen verhalen worden vermeden (8)
 *   NEWS_FEED_OVERRIDES JSON-bestand met vervangende feed-URL's per bron (tests)
 */

import { readFile, writeFile, rename, mkdir, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { XMLParser } from "fast-xml-parser";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_FILE = path.join(ROOT_DIR, "data.js");
export const HISTORY_FILE = path.join(ROOT_DIR, "automation", "history.json");

export const SITE_NAME = "Positivitijd";
export const CATEGORIES = [
  "Samenleving",
  "Natuur & klimaat",
  "Gezondheid & wetenschap",
  "Dieren",
  "Sport",
  "Wereld"
];

export const SOURCES = [
  {
    key: "nos",
    name: "NOS",
    monogram: "N",
    type: "Publieke omroep",
    url: "https://nos.nl",
    hosts: ["nos.nl", "www.nos.nl"],
    feeds: [
      "https://feeds.nos.nl/nosnieuwsalgemeen",
      "https://feeds.nos.nl/nosnieuwsbinnenland",
      "https://feeds.nos.nl/nosnieuwsbuitenland",
      "https://feeds.nos.nl/nosnieuwseconomie",
      "https://feeds.nos.nl/nosnieuwstech",
      "https://feeds.nos.nl/nosnieuwsopmerkelijk"
    ],
    maxItems: 45
  },
  {
    key: "trouw",
    name: "Trouw",
    monogram: "T",
    type: "Landelijk dagblad",
    url: "https://www.trouw.nl",
    hosts: ["trouw.nl", "www.trouw.nl"],
    feeds: ["https://www.trouw.nl/rss.xml"],
    maxItems: 45
  },
  {
    key: "volkskrant",
    name: "de Volkskrant",
    monogram: "V",
    type: "Landelijk dagblad",
    url: "https://www.volkskrant.nl",
    hosts: ["volkskrant.nl", "www.volkskrant.nl"],
    feeds: ["https://www.volkskrant.nl/rss.xml"],
    maxItems: 45
  },
  {
    key: "rtlnieuws",
    name: "RTL Nieuws",
    monogram: "R",
    type: "Nieuwsomroep",
    url: "https://www.rtl.nl/nieuws",
    hosts: ["rtl.nl", "www.rtl.nl"],
    feeds: ["https://www.rtl.nl/nieuws/rss.xml"],
    maxItems: 20
  },
  {
    key: "nrc",
    name: "NRC",
    monogram: "N",
    type: "Landelijk dagblad",
    url: "https://www.nrc.nl",
    hosts: ["nrc.nl", "www.nrc.nl"],
    feeds: ["https://www.nrc.nl/rss/"],
    maxItems: 55
  },
  {
    key: "ad",
    name: "AD",
    monogram: "A",
    type: "Landelijk dagblad",
    url: "https://www.ad.nl",
    hosts: ["ad.nl", "www.ad.nl"],
    feeds: ["https://www.ad.nl/rss.xml"],
    maxItems: 35
  },
  {
    key: "nu",
    name: "NU.nl",
    monogram: "N",
    type: "Nieuwswebsite",
    url: "https://www.nu.nl",
    hosts: ["nu.nl", "www.nu.nl"],
    feeds: [
      "https://www.nu.nl/rss/Algemeen",
      "https://www.nu.nl/rss/Binnenland",
      "https://www.nu.nl/rss/Buitenland",
      "https://www.nu.nl/rss/Economie",
      "https://www.nu.nl/rss/Tech",
      "https://www.nu.nl/rss/Entertainment",
      "https://www.nu.nl/rss/Sport",
      "https://www.nu.nl/rss/Opmerkelijk"
    ],
    maxItems: 45
  }
];

const SOURCE_BY_KEY = new Map(SOURCES.map((source) => [source.key, source]));

// Publieke RSS-feeds verwachten een gewone browserclient; er worden alleen
// feeds en (voor NOS) redirects opgevraagd, nooit volledige artikelteksten.
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

const FEED_TIMEOUT_MS = 20000;
const AI_TIMEOUT_MS = 120000;

const AI_BASES = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  deepseek: "https://api.deepseek.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  openrouter: "https://openrouter.ai/api/v1"
};

const DEFAULT_AI_MODELS = {
  openai: "gpt-6-luna",
  anthropic: "claude-haiku-5-5",
  deepseek: "deepseek-flash",
  gemini: "gemini-3.8-flash",
  openrouter: "openai/gpt-6-luna"
};

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  sbquo: "‚",
  bdquo: "„",
  laquo: "«",
  raquo: "»",
  euro: "€",
  pound: "£",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  times: "×",
  divide: "÷",
  middot: "·",
  bull: "•",
  eacute: "é",
  egrave: "è",
  euml: "ë",
  iuml: "ï",
  ouml: "ö",
  auml: "ä",
  uuml: "ü",
  ccedil: "ç",
  ntilde: "ñ"
};

// Koppen van liveblogs, uitzendingen, opinie en serviceartikelen zijn geen
// zelfstandige positieve verhalen en worden vooraf overgeslagen.
const SKIP_TITLE_PATTERNS = [
  /^\s*live\b/i,
  /\bliveblog\b/i,
  /\bnieuwsuitzending\b/i,
  /\b(bekijk|kijk|luister)\b.*\b(video|live|uitzending|podcast|fragment)\b/i,
  /\bpodcast\b/i,
  /\b(opinie|commentaar|column|hoofdredactioneel|ingezonden|cartoon|recensie)\b/i,
  /\b(horoscoop|weerbericht|puzzel|tv-tip|kijktips|streamingtips)\b/i,
  /^[\s"“]*(video|podcast|live)\s*[:\-–|]/i
];

const STOP_WORDS = new Set([
  "de", "het", "een", "en", "van", "in", "op", "voor", "met", "dat", "die", "is",
  "zijn", "wordt", "naar", "door", "om", "te", "aan", "bij", "uit", "ook", "maar",
  "als", "dan", "nog", "wel", "niet", "geen", "meer", "over", "tot", "kan", "gaan",
  "heeft", "hebben", "werd", "worden", "deze", "dit", "onze", "hun", "zich", "wat",
  "wie", "hoe", "waarom", "waar", "when"
]);

/* ----------------------------------------------------------------------------
   Tekst- en URL-hulpjes
   -------------------------------------------------------------------------- */

export function textOf(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(" ");
  if (typeof value === "object") {
    const cdata = value["#cdata"] ?? value.__cdata;
    if (typeof cdata === "string" || typeof cdata === "number") return String(cdata);
    const text = value["#text"] ?? value.text;
    if (typeof text === "string" || typeof text === "number") return String(text);
    if (Array.isArray(value)) return value.map(textOf).join(" ");
    return "";
  }
  return "";
}

export function cleanText(value) {
  let text = textOf(value);
  if (!text) return "";

  text = text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  text = text
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/?(?:a|abbr|b|bdi|bdo|cite|code|del|em|i|ins|kbd|mark|q|s|small|span|strong|sub|sup|time|u|var)\b[^>]*>/gi, "")
    .replace(/<\/(p|div|li|h[1-6]|section|article|blockquote|tr|td|th)>/gi, " ")
    .replace(/<[^>]+>/g, " ");

  for (let pass = 0; pass < 2; pass += 1) {
    text = text
      .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => {
        try {
          return String.fromCodePoint(parseInt(hex, 16));
        } catch {
          return " ";
        }
      })
      .replace(/&#(\d+);/g, (_match, dec) => {
        try {
          return String.fromCodePoint(Number(dec));
        } catch {
          return " ";
        }
      })
      .replace(/&([a-z][a-z0-9]+);/gi, (match, name) => {
        const replacement = NAMED_ENTITIES[name.toLowerCase()];
        return replacement === undefined ? match : replacement;
      });
  }

  return text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

export function normalizeText(value) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function titleKey(value) {
  return normalizeText(value)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normalizeUrl(rawUrl) {
  const raw = String(rawUrl ?? "").trim();
  try {
    const url = new URL(raw);
    url.hash = "";
    const removable = [];
    for (const key of url.searchParams.keys()) {
      if (/^(utm_|at_|fbclid$|gclid$|mc_|ref$|s_src$|s_cid$|ctid$|cmpid$)/i.test(key)) {
        removable.push(key);
      }
    }
    removable.forEach((key) => url.searchParams.delete(key));
    return url.toString();
  } catch {
    return raw;
  }
}

export function isAllowedUrl(rawUrl, source) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && source.hosts.includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function isoDateInAmsterdam(date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Amsterdam",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

export function formatDutchDate(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate ?? ""));
  if (!match) return String(isoDate ?? "");
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  return new Intl.DateTimeFormat("nl-NL", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(date);
}

export function slugify(value, maxLength = 64) {
  const slug = normalizeText(value)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length <= maxLength) return slug;
  const cut = slug.slice(0, maxLength);
  const lastDash = cut.lastIndexOf("-");
  return (lastDash > 30 ? cut.slice(0, lastDash) : cut).replace(/-+$/g, "");
}

function truncate(value, maxLength) {
  const text = String(value ?? "").trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.!?-]+$/, "")}…`;
}

function clampInt(value, fallback, min, max) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ----------------------------------------------------------------------------
   Feeds lezen
   -------------------------------------------------------------------------- */

export function parseFeed(xml, source) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    trimValues: true,
    parseTagValue: false,
    processEntities: true
  });

  let document;
  try {
    document = parser.parse(xml);
  } catch (error) {
    throw new Error(`XML niet leesbaar: ${error.message}`);
  }

  const channel =
    document?.rss?.channel ??
    document?.feed ??
    document?.["rdf:RDF"]?.channel ??
    document?.["rdf:RDF"];

  if (!channel) return [];

  const rawItems = Array.isArray(channel.item)
    ? channel.item
    : channel.item
      ? [channel.item]
      : Array.isArray(channel.entry)
        ? channel.entry
        : channel.entry
          ? [channel.entry]
          : [];

  return rawItems
    .map((item) => {
      const title = cleanText(item?.title);

      let link = "";
      if (typeof item?.link === "string") {
        link = item.link;
      } else if (Array.isArray(item?.link)) {
        const preferred =
          item.link.find((entry) => entry && typeof entry === "object" && entry["@_rel"] === "alternate") ||
          item.link.find((entry) => typeof entry === "string") ||
          item.link[0];
        link = preferred && typeof preferred === "object" ? preferred["@_href"] || textOf(preferred) : textOf(preferred);
      } else if (item?.link && typeof item.link === "object") {
        link = item.link["@_href"] || textOf(item.link);
      }
      if (!link) link = textOf(item?.guid) || textOf(item?.id);

      const description = cleanText(
        item?.description ??
          item?.["content:encoded"] ??
          item?.["dc:description"] ??
          item?.summary ??
          item?.["media:description"]
      );

      const dateRaw = textOf(
        item?.pubDate ?? item?.published ?? item?.updated ?? item?.["dc:date"] ?? item?.issued
      );
      const publishedAt = dateRaw ? new Date(dateRaw) : null;

      const section = cleanText(
        item?.category ?? item?.["dc:subject"] ?? item?.section ?? ""
      );

      return {
        title,
        url: normalizeUrl(link),
        description,
        publishedAt: publishedAt && !Number.isNaN(publishedAt.getTime()) ? publishedAt : null,
        section,
        sourceKey: source.key
      };
    })
    .filter((item) => item.title && item.url.startsWith("https://") && item.publishedAt);
}

async function fetchFeed(source, feedUrl) {
  const response = await fetch(feedUrl, {
    headers: {
      "user-agent": USER_AGENT,
      accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
      "accept-language": "nl-NL,nl;q=0.9"
    },
    redirect: "follow",
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS)
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const xml = await response.text();
  if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) {
    throw new Error("response is geen RSS/XML-feed");
  }

  const items = parseFeed(xml, source);
  if (!items.length) {
    throw new Error("feed bevat geen bruikbare items");
  }
  return items;
}

export function parseFeedOverrides(raw) {
  if (!raw || !String(raw).trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(String(raw));
  } catch (error) {
    throw new Error(`NEWS_FEED_OVERRIDES is geen geldige JSON: ${error.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("NEWS_FEED_OVERRIDES moet een JSON-object zijn met feed-URL's per bron.");
  }
  return parsed;
}

function feedsFor(source, overrides) {
  const override = overrides?.[source.key];
  if (override === undefined) return source.feeds;
  return (Array.isArray(override) ? override : [override])
    .map((entry) => String(entry ?? "").trim())
    .filter(Boolean);
}

export async function collectCandidates({
  feedOverrides = null,
  now = new Date(),
  maxAgeHours = 48,
  historyUrls = new Set(),
  logger = () => {}
}) {
  const tasks = [];
  for (const source of SOURCES) {
    for (const feedUrl of feedsFor(source, feedOverrides)) {
      tasks.push({ source, feedUrl });
    }
  }

  const results = await Promise.allSettled(
    tasks.map(async ({ source, feedUrl }) => ({
      source,
      items: await fetchFeed(source, feedUrl)
    }))
  );

  const itemsBySource = new Map(SOURCES.map((source) => [source.key, new Map()]));
  const feedErrors = [];
  let okFeeds = 0;

  results.forEach((result, index) => {
    const { source, feedUrl } = tasks[index];
    if (result.status === "fulfilled") {
      okFeeds += 1;
      const bucket = itemsBySource.get(source.key);
      for (const item of result.value.items) {
        if (!bucket.has(item.url)) bucket.set(item.url, item);
      }
    } else {
      feedErrors.push({
        source: source.name,
        feedUrl,
        reason: result.reason?.message || String(result.reason)
      });
    }
  });

  const nowMs = now.getTime();
  const oldestMs = nowMs - maxAgeHours * 3600 * 1000;
  const newestMs = nowMs + 6 * 3600 * 1000;

  const skipped = { tooOld: 0, pattern: 0, outsideHost: 0, history: 0 };
  const rawCandidates = [];

  for (const source of SOURCES) {
    const byTitle = new Map();
    const items = [...itemsBySource.get(source.key).values()].sort(
      (first, second) => second.publishedAt.getTime() - first.publishedAt.getTime()
    );

    for (const item of items) {
      const publishedMs = item.publishedAt.getTime();
      if (publishedMs < oldestMs || publishedMs > newestMs) {
        skipped.tooOld += 1;
        continue;
      }
      if (!isAllowedUrl(item.url, source)) {
        skipped.outsideHost += 1;
        continue;
      }
      if (item.title.length < 12 || SKIP_TITLE_PATTERNS.some((pattern) => pattern.test(item.title))) {
        skipped.pattern += 1;
        continue;
      }
      if (/\/liveblog\//i.test(item.url)) {
        skipped.pattern += 1;
        continue;
      }
      const key = titleKey(item.title);
      if (!key || byTitle.has(key)) continue;
      byTitle.set(key, item);
    }

    const limited = [...byTitle.values()]
      .sort((first, second) => second.publishedAt.getTime() - first.publishedAt.getTime())
      .slice(0, source.maxItems ?? 40);

    for (const item of limited) {
      if (historyUrls.has(item.url)) {
        skipped.history += 1;
        continue;
      }
      rawCandidates.push({
        ...item,
        sourceName: source.name,
        dateIso: isoDateInAmsterdam(item.publishedAt),
        snippet: truncate(item.description, 260)
      });
    }
  }

  rawCandidates.sort(
    (first, second) => second.publishedAt.getTime() - first.publishedAt.getTime()
  );

  // Zelfde kop uit meerdere bronnen: alleen de eerste houden.
  const seenTitleKeys = new Set();
  const deduped = [];
  for (const item of rawCandidates) {
    const key = titleKey(item.title);
    if (seenTitleKeys.has(key)) continue;
    seenTitleKeys.add(key);
    deduped.push(item);
  }

  const candidates = deduped.map((item, index) => ({
    ...item,
    candidateId: `c${index + 1}`
  }));

  return {
    candidates,
    candidateById: new Map(candidates.map((item) => [item.candidateId, item])),
    feedStats: { total: tasks.length, ok: okFeeds, errors: feedErrors },
    skipped
  };
}

/* ----------------------------------------------------------------------------
   AI-aanroep
   -------------------------------------------------------------------------- */

export function inferProvider(model) {
  const value = String(model ?? "").trim().toLowerCase();
  if (value.startsWith("claude")) return "anthropic";
  if (value.startsWith("gemini")) return "gemini";
  if (value.startsWith("deepseek")) return "deepseek";
  if (value.includes("/")) return "openrouter";
  return "openai";
}

export function resolveAiConfig(env = process.env) {
  const apiKey = String(env.AI_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new Error(
      "AI_API_KEY ontbreekt. Stel de API-sleutel in als GitHub-secret (Settings → Secrets and variables → Actions)."
    );
  }

  const model = String(env.AI_MODEL ?? "").trim();
  const provider = (String(env.AI_PROVIDER ?? "").trim().toLowerCase() || inferProvider(model)).toLowerCase();

  if (!(provider in DEFAULT_AI_MODELS)) {
    throw new Error(
      `Onbekende AI_PROVIDER "${provider}". Kies uit: ${Object.keys(DEFAULT_AI_MODELS).join(", ")}.`
    );
  }

  return {
    provider,
    apiKey,
    model: model || DEFAULT_AI_MODELS[provider],
    baseUrl: String(env.AI_BASE_URL ?? "").trim().replace(/\/+$/, "")
  };
}

async function readJsonApiResponse(response, label) {
  const raw = await response.text();
  if (!response.ok) {
    let detail = raw;
    try {
      const parsed = JSON.parse(raw);
      detail = parsed?.error?.message || parsed?.message || raw;
    } catch {
      // Geen JSON-foutbody; gebruik de ruwe tekst.
    }
    const error = new Error(`${label}-API gaf HTTP ${response.status}: ${String(detail).slice(0, 300)}`);
    error.httpStatus = response.status;
    throw error;
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${label}-API gaf geen geldige JSON-respons.`);
  }
}

function contentToText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : part?.text ?? ""))
      .join("");
  }
  return "";
}

export async function requestAiText(config, { system, user }) {
  const base = config.baseUrl || AI_BASES[config.provider];
  const label =
    config.provider === "openai"
      ? "OpenAI"
      : config.provider === "anthropic"
        ? "Anthropic"
        : config.provider === "deepseek"
          ? "DeepSeek"
          : config.provider === "gemini"
            ? "Gemini"
            : "OpenRouter";

  if (config.provider === "anthropic") {
    const response = await fetch(`${base}/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 4096,
        temperature: 0.2,
        system,
        messages: [{ role: "user", content: user }]
      }),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS)
    });
    const data = await readJsonApiResponse(response, label);
    const text = contentToText(data?.content);
    if (!text.trim()) throw new Error(`${label} gaf geen tekst terug.`);
    return text;
  }

  if (config.provider === "gemini") {
    const endpoint = `${base}/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 16384,
          responseMimeType: "application/json"
        }
      }),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS)
    });
    const data = await readJsonApiResponse(response, label);
    const text = contentToText(data?.candidates?.[0]?.content?.parts);
    if (!text.trim()) throw new Error(`${label} gaf geen tekst terug.`);
    return text;
  }

  // OpenAI-compatibel: OpenAI, DeepSeek en OpenRouter.
  const headers = {
    "content-type": "application/json",
    authorization: `Bearer ${config.apiKey}`
  };
  if (config.provider === "openrouter") {
    headers["x-title"] = SITE_NAME;
  }

  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: config.model,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user }
      ]
    }),
    signal: AbortSignal.timeout(AI_TIMEOUT_MS)
  });
  const data = await readJsonApiResponse(response, label);
  const text = contentToText(data?.choices?.[0]?.message?.content);
  if (!text.trim()) throw new Error(`${label} gaf geen tekst terug.`);
  return text;
}

/* ----------------------------------------------------------------------------
   Prompts
   -------------------------------------------------------------------------- */

export function buildSystemPrompt() {
  return [
    `Je bent de eindredacteur van "${SITE_NAME}", een Nederlandstalige nieuwssite die alleen positieve, constructieve en vooruitgangsgerichte verhalen selecteert uit vertrouwde Nederlandse nieuwsmedia.`,
    "De lezer gebruikt de selectie om onderwerpen te vinden voor een podcast. Je oordeelt daarom streng en nauwkeurig: liever minder sterke verhalen dan zwakke, negatieve of niet-kloppende verhalen.",
    "Je verzint nooit feiten en volgt het gevraagde JSON-formaat exact."
  ].join(" ");
}

export function buildUserPrompt(
  candidates,
  { maxArticles = 14, now = new Date(), maxAgeHours = 48 } = {}
) {
  const today = formatDutchDate(isoDateInAmsterdam(now));
  const minTarget = Math.min(8, maxArticles);
  const lookbackLabel = maxAgeHours === 24 ? "24 uur" : `${Math.round(maxAgeHours)} uur`;
  const sourceNames = new Intl.ListFormat("nl", { style: "long", type: "conjunction" }).format(
    SOURCES.map((source) => source.name)
  );

  const compactCandidates = candidates.map((candidate) => {
    const entry = {
      id: candidate.candidateId,
      bron: candidate.sourceName,
      datum: candidate.dateIso,
      kop: candidate.title
    };
    if (candidate.section) entry.rubriek = truncate(candidate.section, 40);
    if (candidate.snippet) entry.omschrijving = candidate.snippet;
    return entry;
  });

  return [
    `Vandaag is ${today}. Hieronder staan ${candidates.length} nieuwskoppen van de afgelopen ${lookbackLabel} uit ${sourceNames}.`,
    "",
    `Kies hieruit maximaal ${maxArticles} verhalen die samen een mooie, gevarieerde editie vormen voor ${SITE_NAME}. Streef naar ${minTarget} tot ${maxArticles} verhalen en kies liever minder dan zwakke verhalen.`,
    "",
    "WAT WEL KIEZEN:",
    "- Verhalen met een duidelijk positieve, hoopvolle of constructieve insteek: oplossingen, vooruitgang, herstel, wetenschappelijke of medische vooruitgang, natuurherstel, gemeenschapszin, behulpzaamheid, inspirerende mensen, positieve sportverhalen en meevallers.",
    "- Verhalen die op zichzelf te begrijpen zijn en nieuwswaardig zijn voor een brede doelgroep.",
    "- Spreid de keuze over de bronnen (maximaal 4 verhalen per bron) en over de categorieën.",
    "",
    "WAT NIET KIEZEN:",
    "- Oorlog, geweld, misdaad, rampen, crises, conflicten, politieke ruzies, economische zorgen, beursnieuws, rechtszaken, gezondheidsangst of sensationeel nieuws, tenzij het verhaal duidelijk over herstel, een oplossing of een positieve wending gaat.",
    "- Liveblogs, nieuwsuitzendingen, video's, podcasts, opinie, columns, recensies, serviceartikelen en reclame.",
    "- Twee keer hetzelfde verhaal of twee koppen over hetzelfde onderwerp.",
    "",
    "CATEGORIE: kies per verhaal precies één van deze categorieën: \"Samenleving\", \"Natuur & klimaat\", \"Gezondheid & wetenschap\", \"Dieren\", \"Sport\", \"Wereld\". Gebruik de spelling precies zoals hier.",
    "",
    "SAMENVATTING:",
    "- Schrijf in het Nederlands, in 1 tot 2 zinnen van samen maximaal 45 woorden, in je eigen woorden. Neem geen zinsdelen letterlijk over.",
    "- Gebruik uitsluitend feiten uit de kop en de omschrijving hieronder. Verzin niets, vul niets aan en doe geen aannames.",
    "- Ontbreekt de omschrijving (dat is vaak zo bij Trouw en de Volkskrant), baseer de samenvatting dan alleen op de kop en blijf voorzichtig. Voeg geen details toe die niet in de kop staan; begin bijvoorbeeld met \"Volgens Trouw ...\".",
    "- Geen clickbait, geen mening, geen \"goed nieuws\"-jargon en geen aanhalingstekens tenzij echt nodig. Eindig met een punt.",
    "- De samenvatting mag niet gelijk zijn aan de kop.",
    "",
    "TREFWOORDEN: 3 tot 6 korte trefwoorden of namen, geschikt om op te zoeken. Geen hekjes en geen dubbele punten.",
    "",
    "Antwoord uitsluitend met geldige JSON in precies dit formaat, zonder uitleg, zonder markdown en zonder codeblokken:",
    "{\"articles\":[{\"id\":\"c1\",\"category\":\"Samenleving\",\"summary\":\"Korte eigen samenvatting.\",\"keywords\":[\"trefwoord\",\"tweede trefwoord\",\"derde trefwoord\"]}]}",
    "",
    "Kandidaten:",
    JSON.stringify(compactCandidates)
  ].join("\n");
}

/* ----------------------------------------------------------------------------
   AI-antwoord verwerken
   -------------------------------------------------------------------------- */

export function parseAiSelection(text) {
  let raw = String(text ?? "").trim();
  raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();

  const parseLoose = (value) => {
    try {
      return JSON.parse(value);
    } catch {
      // Soms staat er een spatie of komma te veel in het antwoord.
      return JSON.parse(value.replace(/,\s*([}\]])/g, "$1"));
    }
  };

  let parsed;
  try {
    parsed = parseLoose(raw);
  } catch {
    // Omringende uitleg: probeer het eerste JSON-object en anders de eerste JSON-array.
    const firstBrace = raw.indexOf("{");
    const firstBracket = raw.indexOf("[");
    const lastBrace = raw.lastIndexOf("}");
    const lastBracket = raw.lastIndexOf("]");
    const snippets = [];
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      snippets.push(raw.slice(firstBrace, lastBrace + 1));
    }
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      snippets.push(raw.slice(firstBracket, lastBracket + 1));
    }
    for (const snippet of snippets) {
      try {
        parsed = parseLoose(snippet);
        break;
      } catch {
        // Volgende vorm proberen.
      }
    }
    if (parsed === undefined) {
      throw new Error("AI-antwoord bevat geen geldige JSON.");
    }
  }

  let list;
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (parsed && typeof parsed === "object") {
    list =
      parsed.articles ??
      parsed.stories ??
      parsed.selection ??
      parsed.items ??
      parsed.verhalen;
  }

  if (!Array.isArray(list)) {
    throw new Error("AI-antwoord bevat geen lijst met verhalen.");
  }
  return list;
}

const CATEGORY_ALIASES = new Map([
  ["samenleving", "Samenleving"],
  ["binnenland", "Samenleving"],
  ["cultuur", "Samenleving"],
  ["media", "Samenleving"],
  ["economie", "Samenleving"],
  ["werk", "Samenleving"],
  ["onderwijs", "Samenleving"],
  ["gezondheid & wetenschap", "Gezondheid & wetenschap"],
  ["gezondheid", "Gezondheid & wetenschap"],
  ["wetenschap", "Gezondheid & wetenschap"],
  ["tech", "Gezondheid & wetenschap"],
  ["technologie", "Gezondheid & wetenschap"],
  ["natuur & klimaat", "Natuur & klimaat"],
  ["natuur", "Natuur & klimaat"],
  ["klimaat", "Natuur & klimaat"],
  ["milieu", "Natuur & klimaat"],
  ["duurzaamheid", "Natuur & klimaat"],
  ["energie", "Natuur & klimaat"],
  ["dieren", "Dieren"],
  ["dier", "Dieren"],
  ["sport", "Sport"],
  ["wereld", "Wereld"],
  ["buitenland", "Wereld"],
  ["internationaal", "Wereld"]
]);

export function normalizeCategory(rawValue, title = "") {
  const raw = String(rawValue ?? "").trim();
  const key = normalizeText(raw).replace(/\s+en\s+/g, " & ").replace(/\s+/g, " ").trim();

  if (CATEGORY_ALIASES.has(key)) {
    const category = CATEGORY_ALIASES.get(key);
    return { category, mapped: CATEGORIES.includes(raw) };
  }

  // Onbekende categorie: probeer op basis van de kop iets passends te kiezen.
  const haystack = normalizeText(`${raw} ${title}`);
  if (/(dier|hond|kat|vogel|vlinder|walvis|zeehond|chimpansee|olifant|paard|bij|insect)/.test(haystack)) {
    return { category: "Dieren", mapped: false };
  }
  if (/(natuur|klimaat|milieu|duurzaam|energie|zonne|windmolen|groen|bos|rivier|waterstof|stikstof|co2|biodivers)/.test(haystack)) {
    return { category: "Natuur & klimaat", mapped: false };
  }
  if (/(wetenschap|onderzoek|universiteit|medisch|gezondheid|ziekenhuis|vaccin|gen|techniek|technologie|ruimte|sterrenkunde|ai\b)/.test(haystack)) {
    return { category: "Gezondheid & wetenschap", mapped: false };
  }
  if (/(sport|voetbal|tennis|schaats|atletiek|wielren|zwem|paralymp|olymp|marathon|darten|formule)/.test(haystack)) {
    return { category: "Sport", mapped: false };
  }
  if (/(buitenland|internationaal|europa|wereld|vs\b|verenigde staten|azie|afrika|amerika|azië)/.test(haystack)) {
    return { category: "Wereld", mapped: false };
  }
  return { category: "Samenleving", mapped: false };
}

export function normalizeSummary(rawSummary, candidate) {
  let text = cleanText(rawSummary);
  if (!text) return "";

  text = text
    .replace(/^[-*•\s]+/, "")
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (text.length < 25) return "";
  if (normalizeText(text).replace(/[^a-z0-9]/g, "") === normalizeText(candidate.title).replace(/[^a-z0-9]/g, "")) {
    return "";
  }

  if (text.length > 480) {
    const shortened = truncate(text, 475);
    text = /[.!?…]$/.test(shortened) ? shortened : `${shortened.replace(/[.!?…]+$/, "")}…`;
  }

  if (!/[.!?…]["'”’)]?$/.test(text)) {
    text = `${text}.`;
  }
  return text;
}

export function normalizeKeywords(rawKeywords, { source, category, title }) {
  const items = Array.isArray(rawKeywords)
    ? rawKeywords
    : typeof rawKeywords === "string"
      ? rawKeywords.split(/[,;|]/)
      : [];

  const result = [];
  const seen = new Set();
  const add = (value) => {
    const keyword = cleanText(value)
      .replace(/^#+/, "")
      .replace(/^[-*•\s]+/, "")
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (keyword.length < 2 || keyword.length > 40) return false;
    const key = normalizeText(keyword);
    if (seen.has(key)) return false;
    seen.add(key);
    result.push(keyword);
    return true;
  };

  for (const item of items) {
    if (result.length >= 6) break;
    add(item);
  }

  // Zorg voor minimaal drie bruikbare zoektermen.
  const fallbackCandidates = [
    source.name,
    category,
    ...title.split(/\s+/).filter((word) => word.length > 4 && !STOP_WORDS.has(normalizeText(word)))
  ];
  for (const candidate of fallbackCandidates) {
    if (result.length >= 3) break;
    add(candidate.replace(/[.,;:!?()"“”]+$/g, ""));
  }

  return result.slice(0, 6);
}

export async function resolveCanonicalUrl(rawUrl, source, log = () => {}) {
  const url = normalizeUrl(rawUrl);
  if (source.key !== "nos") return url;

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (!/^\/l\/\d+\/?$/.test(parsed.pathname)) return url;

  try {
    const response = await fetch(url, {
      redirect: "follow",
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(15000)
    });
    const finalUrl = normalizeUrl(response.url);
    if (response.body) {
      await response.body.cancel().catch(() => {});
    }
    if (response.ok && isAllowedUrl(finalUrl, source)) return finalUrl;
    return url;
  } catch (error) {
    log(`NOS-link ${url} kon niet worden omgeleid (${error.message}); de korte link blijft behouden.`);
    return url;
  }
}

export async function buildArticles(
  selection,
  candidateById,
  {
    maxArticles = 14,
    maxPerSource = 5,
    excludeUrls = new Set(),
    resolveUrl = resolveCanonicalUrl,
    logger = () => {}
  } = {}
) {
  const articles = [];
  const usedUrls = new Set();
  // Eerder gekozen URL's (meestal de definitieve artikel-URL's) tellen mee als
  // bezet. Zo kan een verhaal dat via een korte of redirect-link opnieuw in de
  // feed staat niet nog een keer worden gekozen.
  const occupiedUrls = new Set([...excludeUrls].map((url) => normalizeUrl(url)));
  const warnings = [];
  const seenCandidates = new Set();
  const perSourceCount = new Map();
  const slugs = new Set();

  for (let index = 0; index < selection.length; index += 1) {
    if (articles.length >= maxArticles) break;

    const entry = selection[index];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      warnings.push("Niet-object in de AI-selectie genegeerd.");
      continue;
    }

    let candidateId = String(
      entry.id ?? entry.candidateId ?? entry.candidate_id ?? entry.candidate ?? ""
    ).trim().toLowerCase();
    if (!candidateById.has(candidateId) && candidateById.has(`c${candidateId}`)) {
      candidateId = `c${candidateId}`;
    }

    const candidate = candidateById.get(candidateId);
    if (!candidate) {
      warnings.push(`Onbekende kandidaat-id "${entry.id ?? entry.candidateId ?? "?"}" genegeerd.`);
      continue;
    }
    if (seenCandidates.has(candidateId)) continue;

    const source = SOURCE_BY_KEY.get(candidate.sourceKey);
    const sourceCount = perSourceCount.get(candidate.sourceKey) || 0;
    if (sourceCount >= maxPerSource) {
      warnings.push(`Meer dan ${maxPerSource} verhalen van ${source.name}; "${truncate(candidate.title, 45)}" overgeslagen.`);
      continue;
    }

    const categoryResult = normalizeCategory(
      entry.category ?? entry.categorie ?? entry.categorieën,
      candidate.title
    );
    if (!categoryResult.mapped) {
      warnings.push(`Categorie voor ${candidateId} ("${entry.category ?? "?"}") omgezet naar "${categoryResult.category}".`);
    }

    const summary = normalizeSummary(entry.summary ?? entry.samenvatting, candidate);
    if (!summary) {
      warnings.push(`Ongeldige of te korte samenvatting voor ${candidateId}; verhaal overgeslagen.`);
      continue;
    }

    let url;
    try {
      url = await resolveUrl(candidate.url, source, logger);
    } catch (error) {
      warnings.push(`Link van ${candidateId} kon niet worden gecontroleerd (${error.message}); overgeslagen.`);
      continue;
    }
    if (!isAllowedUrl(url, source)) {
      warnings.push(`Link van ${candidateId} wijst niet naar ${source.name}; overgeslagen.`);
      continue;
    }
    if (occupiedUrls.has(normalizeUrl(url)) || occupiedUrls.has(normalizeUrl(candidate.url))) {
      warnings.push(`Verhaal ${candidateId} was al eerder gekozen; overgeslagen.`);
      continue;
    }
    const pathname = new URL(url).pathname;
    if (/\/(video|liveblog)\//i.test(pathname)) {
      warnings.push(`Video of liveblog (${candidateId}) overgeslagen.`);
      continue;
    }

    const keywords = normalizeKeywords(entry.keywords ?? entry.trefwoorden, {
      source,
      category: categoryResult.category,
      title: candidate.title
    });

    const baseSlug = slugify(candidate.title, 64) || `verhaal-${articles.length + 1}`;
    let id = baseSlug;
    let suffix = 2;
    while (slugs.has(id)) {
      id = `${baseSlug}-${suffix}`;
      suffix += 1;
    }
    slugs.add(id);

    seenCandidates.add(candidateId);
    perSourceCount.set(candidate.sourceKey, sourceCount + 1);

    const article = {
      id,
      title: candidate.title,
      url,
      source: source.key,
      date: candidate.dateIso,
      category: categoryResult.category,
      summary,
      keywords
    };

    occupiedUrls.add(normalizeUrl(candidate.url));
    occupiedUrls.add(normalizeUrl(url));
    usedUrls.add(candidate.url);
    usedUrls.add(url);
    usedUrls.add(normalizeUrl(url));

    articles.push({ ...article, _rank: index, _feedUrl: candidate.url });
  }

  articles.sort(
    (first, second) => second.date.localeCompare(first.date) || first._rank - second._rank
  );

  const finalArticles = articles.map(({ _rank, _feedUrl, ...article }) => article);
  return { articles: finalArticles, usedUrls: [...usedUrls], warnings };
}

/* ----------------------------------------------------------------------------
   Bestanden lezen en schrijven
   -------------------------------------------------------------------------- */

export async function readHistory(historyFile = HISTORY_FILE) {
  try {
    const raw = await readFile(historyFile, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && parsed.used && typeof parsed.used === "object") {
      return parsed.used;
    }
    return {};
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw new Error(`Kon ${path.basename(historyFile)} niet lezen: ${error.message}`);
  }
}

export function recentHistory(used, now, historyDays) {
  const cutoff = isoDateInAmsterdam(new Date(now.getTime() - historyDays * 86400000));
  const recent = {};
  for (const [url, date] of Object.entries(used || {})) {
    if (typeof date === "string" && date >= cutoff) {
      recent[normalizeUrl(url)] = date;
    }
  }
  return recent;
}

async function writeFileAtomic(target, content) {
  await mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.tmp`;
  await writeFile(temporary, content, "utf8");
  try {
    await rename(temporary, target);
  } catch {
    // Op sommige Windows-systemen kan een bestaand bestand niet direct worden vervangen.
    await writeFile(target, content, "utf8");
    await unlink(temporary).catch(() => {});
  }
}

export async function writeDataFile(articles, meta, dataFile = DATA_FILE) {
  const publicSources = SOURCES.map(({ key, name, monogram, type, url }) => ({
    key,
    name,
    monogram,
    type,
    url
  }));

  const content = [
    "/*",
    ` * ${SITE_NAME} — gecureerde data`,
    " * ----------------------------------------------------------------------------",
    " * Dit bestand wordt automatisch bijgewerkt door scripts/update-news.mjs.",
    ` * Laatste update: ${formatDutchDate(meta.updatedAt)}.`,
    " * Handmatig aanpassen kan ook; zie README.md.",
    " */",
    "",
    `window.NEWS_META = ${JSON.stringify(meta, null, 2)};`,
    "",
    `window.NEWS_SOURCES = ${JSON.stringify(publicSources, null, 2)};`,
    "",
    `window.NEWS_ARTICLES = ${JSON.stringify(articles, null, 2)};`,
    ""
  ].join("\n");

  await writeFileAtomic(dataFile, content);
}

export async function writeHistoryFile(
  historyFile,
  mergedHistory,
  { historyDays = 8, now = new Date() } = {}
) {
  const content = `${JSON.stringify(
    {
      updatedAt: now.toISOString(),
      lookbackDays: historyDays,
      used: Object.fromEntries(
        Object.entries(mergedHistory).sort(([first], [second]) => first.localeCompare(second))
      )
    },
    null,
    2
  )}\n`;
  await writeFileAtomic(historyFile, content);
}

/* ----------------------------------------------------------------------------
   Hoofdproces
   -------------------------------------------------------------------------- */

function isRetryableAiError(error) {
  const status = error?.httpStatus;
  if (status && [400, 401, 403, 404].includes(status)) return false;
  if (/ontbreekt|Onbekende AI_PROVIDER/i.test(error?.message || "")) return false;
  return true;
}

export async function runUpdate({
  env = process.env,
  dryRun = false,
  now = new Date(),
  logger = console.log,
  dataFile = DATA_FILE,
  historyFile = HISTORY_FILE
} = {}) {
  const log = (message) => logger(`[${SITE_NAME}] ${message}`);

  const feedOverrides = parseFeedOverrides(env.NEWS_FEED_OVERRIDES);
  const maxArticles = clampInt(env.MAX_ARTICLES, 14, 5, 24);
  const minArticles = Math.min(
    maxArticles,
    clampInt(env.MIN_ARTICLES, Math.min(6, maxArticles), 1, maxArticles)
  );
  const maxAgeHours = clampInt(env.MAX_AGE_HOURS, 48, 6, 168);
  const historyDays = clampInt(env.HISTORY_DAYS, 8, 1, 30);
  const maxPerSource = clampInt(env.MAX_PER_SOURCE, 5, 1, 8);

  const ai = resolveAiConfig(env);

  const previousUsed = await readHistory(historyFile);
  const recentUsed = recentHistory(previousUsed, now, historyDays);
  const historyUrls = new Set(Object.keys(recentUsed));

  const { candidates, candidateById, feedStats, skipped } = await collectCandidates({
    feedOverrides,
    now,
    maxAgeHours,
    historyUrls,
    logger: log
  });

  for (const feedError of feedStats.errors) {
    log(`Feed overgeslagen (${feedError.source}): ${feedError.reason}.`);
  }

  log(
    `Feeds: ${feedStats.ok}/${feedStats.total} gelukt; ${candidates.length} kandidaten binnen ${maxAgeHours} uur ` +
      `(overgeslagen: ${skipped.tooOld} te oud, ${skipped.pattern} ongewenst onderwerp, ` +
      `${skipped.outsideHost} externe link, ${skipped.history} eerder gebruikt).`
  );

  if (feedStats.ok < 3) {
    throw new Error(
      `Te weinig feeds bereikbaar (${feedStats.ok} van ${feedStats.total}). De huidige selectie blijft staan.`
    );
  }
  if (candidates.length < 12) {
    throw new Error(
      `Te weinig bruikbare kandidaten (${candidates.length}). De huidige selectie blijft staan.`
    );
  }

  log(`Selectie via ${ai.provider} (${ai.model}); maximaal ${maxArticles} verhalen.`);

  const systemPrompt = buildSystemPrompt();
  const userPrompt = buildUserPrompt(candidates, { maxArticles, now, maxAgeHours });

  let finalResult = null;
  let lastError = null;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const text = await requestAiText(ai, { system: systemPrompt, user: userPrompt });
      const selection = parseAiSelection(text);
      const result = await buildArticles(selection, candidateById, {
        maxArticles,
        maxPerSource,
        excludeUrls: historyUrls,
        logger: log
      });

      for (const warning of result.warnings) log(`Let op: ${warning}`);

      if (result.articles.length < minArticles) {
        throw new Error(
          `AI leverde ${result.articles.length} geldige verhalen; minimaal ${minArticles} nodig.`
        );
      }
      finalResult = result;
      break;
    } catch (error) {
      lastError = error;
      if (attempt === 1 && isRetryableAiError(error)) {
        log(`Poging ${attempt} mislukt (${error.message}); tweede poging volgt.`);
        await sleep(3000);
      } else {
        break;
      }
    }
  }

  if (!finalResult) {
    throw new Error(
      `Nieuwe selectie maken mislukt: ${lastError?.message || "onbekende fout"}. De huidige selectie blijft staan.`
    );
  }

  const { articles, usedUrls } = finalResult;
  const today = isoDateInAmsterdam(now);
  const meta = {
    updatedAt: today,
    updatedAtIso: now.toISOString(),
    articleCount: articles.length
  };

  const mergedHistory = { ...recentUsed };
  for (const url of usedUrls) {
    mergedHistory[normalizeUrl(url)] = today;
  }

  if (!dryRun) {
    await writeDataFile(articles, meta, dataFile);
    await writeHistoryFile(historyFile, mergedHistory, { historyDays, now });
    log(`data.js bijgewerkt met ${articles.length} verhalen van ${today}.`);
  } else {
    log(`Dry run: ${articles.length} verhalen gekozen; data.js en geschiedenis niet aangepast.`);
  }

  const categoryCounts = {};
  for (const article of articles) {
    categoryCounts[article.category] = (categoryCounts[article.category] || 0) + 1;
  }
  log(
    `Verdeling: ${Object.entries(categoryCounts)
      .map(([category, count]) => `${category} ${count}`)
      .join(", ")}.`
  );

  return { articles, meta, usedUrls, categoryCounts };
}

/* ----------------------------------------------------------------------------
   CLI
   -------------------------------------------------------------------------- */

const isMain =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const dryRun = process.argv.includes("--dry-run");
  runUpdate({ env: process.env, dryRun })
    .then((result) => {
      if (dryRun) {
        for (const article of result.articles) {
          console.log(`- [${article.category}] ${article.title} (${article.source})`);
        }
      }
    })
    .catch((error) => {
      console.error(`[${SITE_NAME}] Update mislukt: ${error.message}`);
      process.exitCode = 1;
    });
}
