/*
 * Positivitijd — app
 * ----------------------------------------------------------------------------
 * Vanilla JavaScript, geen dependencies en geen build-stap.
 * Verantwoordelijk voor: filteren, zoeken, sorteren, "Verras me" en het
 * opbouwen van de verhalenlijst en bronnenlijst.
 */

(function () {
  "use strict";

  const articles = Array.isArray(window.NEWS_ARTICLES) ? window.NEWS_ARTICLES : [];
  const sources = Array.isArray(window.NEWS_SOURCES) ? window.NEWS_SOURCES : [];
  const sourceMap = new Map(sources.map((source) => [source.key, source]));

  const els = {
    grid: document.getElementById("story-grid"),
    empty: document.getElementById("empty-state"),
    emptyReset: document.getElementById("reset-empty"),
    resultCount: document.getElementById("result-count"),
    resetFilters: document.getElementById("reset-filters"),
    filters: document.getElementById("category-filters"),
    search: document.getElementById("search-input"),
    clearSearch: document.getElementById("clear-search"),
    sort: document.getElementById("sort-select"),
    surprise: document.getElementById("surprise-btn"),
    surpriseStatus: document.getElementById("surprise-status"),
    sourceList: document.getElementById("source-list"),
    totalCounters: document.querySelectorAll("[data-total-count]")
  };

  /* ------------------------------------------------------------------------
     Hulpjes
     ------------------------------------------------------------------------ */

  const escapeHTML = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (character) => {
      const entities = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      };
      return entities[character];
    });

  const normalizeText = (value) =>
    String(value ?? "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

  const slugify = (value) =>
    normalizeText(value)
      .replace(/&/g, " ")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

  const dateFormatter = new Intl.DateTimeFormat("nl-NL", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  });

  const formatDate = (isoDate) => {
    const parts = String(isoDate).split("-").map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) {
      return isoDate;
    }
    return dateFormatter.format(new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])));
  };

  const storyWord = (count) => (count === 1 ? "verhaal" : "verhalen");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  /* ------------------------------------------------------------------------
     Data voorbereiden
     ------------------------------------------------------------------------ */

  if (!articles.length || !els.grid) {
    if (els.grid) {
      els.grid.innerHTML =
        '<p class="noscript-note">De verhalen konden niet worden geladen. Controleer of <code>data.js</code> naast <code>index.html</code> staat.</p>';
    }
    return;
  }

  const indexedArticles = articles.map((article, index) => {
    const fallbackSource = {
      key: article.source || "onbekend",
      name: article.source || "Onbekende bron",
      monogram: "?",
      type: "Nieuwsbron",
      url: "#"
    };
    const source = sourceMap.get(article.source) || fallbackSource;

    return {
      ...article,
      _index: index,
      _source: source,
      _dateLabel: formatDate(article.date),
      _haystack: normalizeText(
        [
          article.title,
          article.summary,
          article.category,
          article.date,
          formatDate(article.date),
          source.name,
          source.type,
          ...(Array.isArray(article.keywords) ? article.keywords : [])
        ].join(" ")
      )
    };
  });

  // Categorieën in volgorde van eerste verschijning in de data.
  const categoryMap = new Map();
  indexedArticles.forEach((article) => {
    if (!categoryMap.has(article.category)) {
      categoryMap.set(article.category, {
        name: article.category,
        key: slugify(article.category),
        count: 0
      });
    }
    categoryMap.get(article.category).count += 1;
  });

  // Vaste categorievolgorde, zodat de filterknoppen elke dag hetzelfde blijven.
  const categoryOrder = ["Samenleving", "Natuur & klimaat", "Gezondheid & wetenschap", "Dieren", "Sport", "Wereld"];
  const orderedCategoryNames = [
    ...categoryOrder.filter((name) => categoryMap.has(name)),
    ...[...categoryMap.keys()].filter((name) => !categoryOrder.includes(name))
  ];

  const categoryDefs = [
    { name: "Alles", key: "all", count: indexedArticles.length },
    ...orderedCategoryNames.map((name) => categoryMap.get(name))
  ];

  /* ------------------------------------------------------------------------
     State
     ------------------------------------------------------------------------ */

  const state = {
    category: "Alles",
    query: "",
    sort: "newest"
  };

  let currentVisible = [];
  let initialRenderDone = false;
  let lastSurpriseId = null;
  let surpriseTimer = null;

  /* ------------------------------------------------------------------------
     Markup
     ------------------------------------------------------------------------ */

  const leadDecoration = `
    <div class="lead-deco" aria-hidden="true">
      <svg viewBox="0 0 400 400" focusable="false">
        <circle cx="322" cy="322" r="70" fill="currentColor" opacity=".75"/>
        <g fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="322" cy="322" r="124"/>
          <circle cx="322" cy="322" r="184"/>
          <circle cx="322" cy="322" r="246"/>
        </g>
      </svg>
    </div>`;

  const arrowIcon = `
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M4.5 11.5l7-7M6 4.5h5.5V10" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;

  const storyCardHTML = (article, index, isLead) => {
    const source = article._source;
    const sourceName = escapeHTML(source.name);
    const sourceKey = escapeHTML(source.key);
    const title = escapeHTML(article.title);
    const url = escapeHTML(article.url);
    const category = escapeHTML(article.category);
    const categoryClass = `cat-${slugify(article.category)}`;
    const dateLabel = escapeHTML(article._dateLabel);
    const dateIso = escapeHTML(article.date);
    const summary = escapeHTML(article.summary);
    const sourceType = escapeHTML(source.type);

    return `
      <article class="story-card${isLead ? " story-card--lead" : ""}" data-id="${escapeHTML(article.id)}" style="--i:${Math.min(index, 8)}">
        ${isLead ? leadDecoration : ""}
        <div class="story-top">
          <div class="story-labels">
            <span class="category-pill ${categoryClass}">${category}</span>
            ${isLead ? '<span class="lead-flag">Uitgelicht</span>' : ""}
          </div>
          <time class="story-date" datetime="${dateIso}">${dateLabel}</time>
        </div>

        <h3 class="story-title">
          <a
            href="${url}"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="${title} — lees bij ${sourceName} (opent in nieuw tabblad)"
          >${title}</a>
        </h3>

        <p class="story-summary">${summary}</p>

        <div class="story-footer">
          <div class="source-chip">
            <span class="source-mark" data-source="${sourceKey}" aria-hidden="true">${escapeHTML(source.monogram)}</span>
            <span class="source-text">
              <span class="source-name">${sourceName}</span>
              <span class="source-type">${sourceType}</span>
            </span>
          </div>

          <a
            class="read-link"
            href="${url}"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Lees dit verhaal bij ${sourceName} (opent in nieuw tabblad)"
          >
            Lees bij ${sourceName}
            ${arrowIcon}
          </a>
        </div>
      </article>`;
  };

  /* ------------------------------------------------------------------------
     Filteren, sorteren en renderen
     ------------------------------------------------------------------------ */

  const getQueryTokens = () =>
    normalizeText(state.query).trim().split(/\s+/).filter(Boolean);

  const getVisibleArticles = () => {
    const tokens = getQueryTokens();

    const filtered = indexedArticles.filter((article) => {
      if (state.category !== "Alles" && article.category !== state.category) {
        return false;
      }
      return tokens.every((token) => article._haystack.includes(token));
    });

    filtered.sort((first, second) => {
      const comparison =
        state.sort === "oldest"
          ? first.date.localeCompare(second.date)
          : second.date.localeCompare(first.date);
      return comparison !== 0 ? comparison : first._index - second._index;
    });

    return filtered;
  };

  const updateChipStates = () => {
    els.filters.querySelectorAll(".filter-chip").forEach((chip) => {
      chip.setAttribute("aria-pressed", String(chip.dataset.category === state.category));
    });
  };

  const updateResultMeta = () => {
    const total = indexedArticles.length;
    const visible = currentVisible.length;
    const hasCategoryFilter = state.category !== "Alles";
    const hasQuery = state.query.trim().length > 0;
    const isFiltered = hasCategoryFilter || hasQuery;

    if (visible === 0) {
      els.resultCount.textContent = "Geen verhalen gevonden";
    } else if (!isFiltered) {
      els.resultCount.textContent = `${visible} ${storyWord(visible)} in de selectie`;
    } else {
      els.resultCount.textContent = `${visible} van de ${total} ${storyWord(total)}`;
    }

    els.resetFilters.hidden = !isFiltered;
    els.clearSearch.hidden = state.query.length === 0;
  };

  const render = ({ initial = false } = {}) => {
    currentVisible = getVisibleArticles();

    els.grid.classList.remove("is-initial");
    if (initial && !initialRenderDone) {
      els.grid.classList.add("is-initial");
      initialRenderDone = true;
    }

    els.grid.innerHTML = currentVisible
      .map((article, index) => storyCardHTML(article, index, index === 0))
      .join("");

    const hasResults = currentVisible.length > 0;
    els.grid.hidden = !hasResults;
    els.empty.hidden = hasResults;

    updateResultMeta();
  };

  const buildCategoryChips = () => {
    els.filters.innerHTML = categoryDefs
      .map((category) => {
        const isActive = category.name === state.category;
        return `
          <button
            type="button"
            class="filter-chip cat-${category.key}"
            data-category="${escapeHTML(category.name)}"
            aria-pressed="${isActive}"
          >
            <span class="chip-dot" aria-hidden="true"></span>
            <span>${escapeHTML(category.name)}</span>
            <span class="chip-count" aria-hidden="true">${category.count}</span>
          </button>`;
      })
      .join("");
  };

  const resetFilters = (focusTarget) => {
    state.category = "Alles";
    state.query = "";
    els.search.value = "";
    updateChipStates();
    render();

    if (focusTarget === "search") {
      els.search.focus({ preventScroll: true });
    } else {
      const allChip = els.filters.querySelector('.filter-chip[data-category="Alles"]');
      if (allChip) {
        allChip.focus({ preventScroll: true });
      }
    }
  };

  /* ------------------------------------------------------------------------
     Bronnenlijst
     ------------------------------------------------------------------------ */

  const renderSourceList = () => {
    if (!els.sourceList) {
      return;
    }

    const countsBySource = new Map();
    indexedArticles.forEach((article) => {
      const key = article._source.key;
      countsBySource.set(key, (countsBySource.get(key) || 0) + 1);
    });

    const rows = sources
      .filter((source) => countsBySource.has(source.key))
      .map((source) => {
        const count = countsBySource.get(source.key);
        const countLabel = `${count} ${storyWord(count)}`;

        return `
          <li class="source-item">
            <a
              class="source-link"
              href="${escapeHTML(source.url)}"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="${escapeHTML(source.name)} — ${countLabel} in deze selectie — homepage bezoeken (opent in nieuw tabblad)"
            >
              <span class="source-mark" data-source="${escapeHTML(source.key)}" aria-hidden="true">${escapeHTML(source.monogram)}</span>
              <span class="source-info">
                <span class="source-name">${escapeHTML(source.name)}</span>
                <span class="source-type">${escapeHTML(source.type)}</span>
              </span>
              <span class="source-count" aria-hidden="true">${countLabel}</span>
              <svg class="source-arrow" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                <path d="M4.5 11.5l7-7M6 4.5h5.5V10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </a>
          </li>`;
      })
      .join("");

    els.sourceList.innerHTML = rows;
  };

  /* ------------------------------------------------------------------------
     Event listeners
     ------------------------------------------------------------------------ */

  els.filters.addEventListener("click", (event) => {
    const chip = event.target.closest(".filter-chip");
    if (!chip) {
      return;
    }

    state.category = chip.dataset.category || "Alles";
    updateChipStates();
    render();
  });

  els.search.addEventListener("input", (event) => {
    state.query = event.target.value;
    render();
  });

  // Vangt onder meer het wissen via Escape in type="search" op.
  els.search.addEventListener("search", (event) => {
    state.query = event.target.value;
    render();
  });

  els.clearSearch.addEventListener("click", () => {
    state.query = "";
    els.search.value = "";
    render();
    els.search.focus({ preventScroll: true });
  });

  els.sort.addEventListener("change", (event) => {
    state.sort = event.target.value;
    render();
  });

  els.resetFilters.addEventListener("click", () => {
    resetFilters("chips");
  });

  els.emptyReset.addEventListener("click", () => {
    resetFilters("search");
  });

  els.surprise.addEventListener("click", () => {
    // Als de huidige filters niets opleveren: eerst terug naar alle verhalen.
    if (!currentVisible.length) {
      resetFilters("none");
    }

    const pool = currentVisible;
    if (!pool.length) {
      return;
    }

    const candidates =
      pool.length > 1 ? pool.filter((article) => article.id !== lastSurpriseId) : pool;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    lastSurpriseId = pick.id;

    const safeId = window.CSS && typeof window.CSS.escape === "function" ? window.CSS.escape(pick.id) : pick.id;
    const card = els.grid.querySelector(`[data-id="${safeId}"]`);
    if (!card) {
      return;
    }

    els.grid.querySelectorAll(".is-spotlight").forEach((item) => item.classList.remove("is-spotlight"));
    card.classList.add("is-spotlight");

    card.scrollIntoView({
      behavior: reducedMotion.matches ? "auto" : "smooth",
      block: "center"
    });

    els.surpriseStatus.textContent = `Willekeurig verhaal: ${pick.title}, van ${pick._source.name}.`;

    window.clearTimeout(surpriseTimer);
    surpriseTimer = window.setTimeout(() => {
      card.classList.remove("is-spotlight");
    }, 3000);
  });

  /* ------------------------------------------------------------------------
     Start
     ------------------------------------------------------------------------ */

  const meta = window.NEWS_META && typeof window.NEWS_META === "object" ? window.NEWS_META : null;
  if (meta && /^\d{4}-\d{2}-\d{2}$/.test(String(meta.updatedAt || ""))) {
    document.querySelectorAll("[data-updated-date]").forEach((element) => {
      element.textContent = formatDate(meta.updatedAt);
      if (element.tagName === "TIME") {
        element.setAttribute("datetime", meta.updatedAt);
      }
    });
  }

  els.totalCounters.forEach((counter) => {
    counter.textContent = String(indexedArticles.length);
  });

  buildCategoryChips();
  renderSourceList();
  render({ initial: true });
})();
