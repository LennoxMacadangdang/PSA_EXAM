"use strict";

/* ---------- Config ---------- */
// World Bank API (free, no API key). Two endpoints are combined:
//  - country list: name, capital, region, income level
//  - population indicator: most recent non-empty value per country
const COUNTRIES_URL = "https://api.worldbank.org/v2/country?format=json&per_page=400";
const POPULATION_URL =
  "https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?format=json&per_page=400&mrnev=1";
const FLAG_URL = (iso2) => `https://flagcdn.com/w160/${iso2.toLowerCase()}.png`;
const TIMEOUT_MS = 15000;

/* ---------- State ---------- */
// status: "loading" | "success" | "error"
const state = {
  status: "loading",
  error: "",
  countries: [],
  query: "",
  region: "all",
  sort: "name",
};

/* ---------- DOM ---------- */
const els = {
  search: document.getElementById("search"),
  region: document.getElementById("region"),
  sort: document.getElementById("sort"),
  refresh: document.getElementById("refresh"),
  count: document.getElementById("count"),
  status: document.getElementById("status"),
  list: document.getElementById("list"),
  dialog: document.getElementById("details"),
  dialogBody: document.getElementById("details-body"),
  dialogClose: document.getElementById("details-close"),
  stats: document.getElementById("stats"),
  statCount: document.getElementById("stat-count"),
  statPop: document.getElementById("stat-pop"),
  statRegions: document.getElementById("stat-regions"),
};

const numberFmt = new Intl.NumberFormat("en-US");
const compactFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });

// Stable colour per region name, used for the card accent and pill.
function regionColor(region) {
  let hash = 0;
  for (const ch of region || "") hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${hash}, 55%, 38%)`;
}

/* ---------- Data layer ---------- */
// Fetch JSON with a timeout and clear error messages.
async function getJSON(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`The server responded with status ${response.status}.`);
  }
  return response.json();
}

async function fetchCountries() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    // Both requests run in parallel.
    const [countriesRes, populationRes] = await Promise.all([
      getJSON(COUNTRIES_URL, controller.signal),
      getJSON(POPULATION_URL, controller.signal),
    ]);

    // World Bank responses look like [metadata, records]. Errors come back
    // as [{ message: [...] }] with no records array.
    const countryRows = countriesRes?.[1];
    const populationRows = populationRes?.[1];
    if (!Array.isArray(countryRows) || !Array.isArray(populationRows)) {
      throw new Error("The API returned an unexpected response.");
    }

    const populationByCode = new Map(
      populationRows.map((row) => [row.countryiso3code, { value: row.value, year: row.date }])
    );

    return countryRows
      .filter((c) => c && c.id && c.name && c.region?.value !== "Aggregates") // drop regional groupings
      .map((c) => {
        const pop = populationByCode.get(c.id);
        return {
          cca3: c.id,
          name: { common: c.name },
          flags: { png: FLAG_URL(c.iso2Code), alt: `Flag of ${c.name}` },
          capital: c.capitalCity ? [c.capitalCity] : [],
          region: c.region?.value || "",
          incomeLevel: c.incomeLevel?.value || "",
          population: pop?.value ?? null,
          populationYear: pop?.year ?? null,
        };
      });
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error("The request took too long. Check your connection and try again.");
    }
    if (err instanceof TypeError) {
      throw new Error("Could not reach the API. Check your internet connection.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function loadCountries() {
  setState({ status: "loading", error: "" });
  try {
    const countries = await fetchCountries();
    populateRegions(countries);
    setState({ status: "success", countries });
  } catch (err) {
    setState({ status: "error", error: err.message });
  }
}

/* ---------- State helpers ---------- */
function setState(patch) {
  Object.assign(state, patch);
  render();
}

function getVisibleCountries() {
  const q = state.query.trim().toLowerCase();

  const filtered = state.countries.filter((c) => {
    const matchesRegion = state.region === "all" || c.region === state.region;
    if (!matchesRegion) return false;
    if (!q) return true;
    const capitals = (c.capital || []).join(" ").toLowerCase();
    return c.name.common.toLowerCase().includes(q) || capitals.includes(q);
  });

  const sorters = {
    name: (a, b) => a.name.common.localeCompare(b.name.common),
    population: (a, b) => (b.population || 0) - (a.population || 0),
  };
  return filtered.sort(sorters[state.sort]);
}

/* ---------- Rendering ---------- */
function render() {
  const busy = state.status === "loading";
  els.refresh.disabled = busy;
  els.refresh.textContent = busy ? "Loading…" : "Refresh";
  els.list.setAttribute("aria-busy", String(busy));
  els.stats.classList.toggle("is-loading", busy);

  if (state.status === "loading") return renderLoading();
  if (state.status === "error") return renderError();
  renderList();
}

function showStatus(node) {
  els.status.replaceChildren(node);
  els.status.hidden = false;
}

function renderLoading() {
  els.status.hidden = true;
  els.status.replaceChildren();
  els.count.textContent = "Fetching countries from the World Bank…";

  // Placeholder cards with the same shape as real ones, so the layout doesn't jump.
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < 12; i++) {
    const card = el("li", { class: "skeleton", "aria-hidden": "true" });
    const body = el("div", { class: "sk-body" });
    body.append(el("div", { class: "sk-line w70" }), el("div", { class: "sk-line w50" }), el("div", { class: "sk-line w30" }));
    card.append(el("div", { class: "sk-block" }), body);
    fragment.append(card);
  }
  els.list.replaceChildren(fragment);
}

function updateStats(items) {
  const total = items.reduce((sum, c) => sum + (c.population || 0), 0);
  els.statCount.textContent = numberFmt.format(items.length);
  els.statPop.textContent = compactFmt.format(total);
  els.statRegions.textContent = numberFmt.format(new Set(items.map((c) => c.region).filter(Boolean)).size);
}

function renderError() {
  els.list.replaceChildren();
  els.count.textContent = "";
  updateStats([]);

  const wrap = el("div", { class: "message error", role: "alert" });
  const retry = el("button", { type: "button", class: "btn" }, "Try again");
  retry.addEventListener("click", loadCountries);
  wrap.append(el("h2", {}, "Couldn't load countries"), el("p", {}, state.error), retry);
  showStatus(wrap);
}

function renderList() {
  const items = getVisibleCountries();
  updateStats(items);
  els.count.textContent = `Showing ${numberFmt.format(items.length)} of ${numberFmt.format(state.countries.length)} countries`;

  if (items.length === 0) {
    const wrap = el("div", { class: "message" });
    const reset = el("button", { type: "button", class: "btn" }, "Clear search and filters");
    reset.addEventListener("click", resetFilters);
    const text = state.countries.length === 0
      ? "The API returned no countries. Try refreshing."
      : "Try a different spelling or choose another region.";
    wrap.append(el("h2", {}, "No countries match"), el("p", {}, text), reset);
    els.list.replaceChildren();
    showStatus(wrap);
    return;
  }

  els.status.hidden = true;
  els.status.replaceChildren();

  const fragment = document.createDocumentFragment();
  for (const country of items) fragment.append(renderRow(country));
  els.list.replaceChildren(fragment);
}

function renderRow(c) {
  const li = el("li");
  const card = el("button", { type: "button", class: "card" });
  card.style.setProperty("--tag", regionColor(c.region));

  const flag = el("img", {
    class: "flag",
    src: c.flags?.png || "",
    alt: "",
    loading: "lazy",
  });
  flag.addEventListener("error", () => (flag.style.visibility = "hidden"));

  const body = el("span", { class: "card-body" });
  body.append(el("span", { class: "card-name" }, c.name.common));
  body.append(el("span", { class: "card-capital" }, c.capital?.[0] || "No capital listed"));
  if (c.region) body.append(el("span", { class: "pill" }, c.region));

  const pop = el("span", { class: "card-pop" }, c.population != null ? numberFmt.format(c.population) : "Population n/a");
  if (c.population != null) pop.append(el("span", { class: "unit" }, " people"));
  body.append(pop);

  card.append(flag, body);
  card.addEventListener("click", () => openDetails(c));
  li.append(card);
  return li;
}

/* ---------- Details dialog ---------- */
function openDetails(c) {
  const rows = [
    ["Capital", c.capital?.join(", ") || "—"],
    ["Region", c.region || "—"],
    ["Income level", c.incomeLevel || "—"],
    [
      "Population",
      c.population != null ? `${numberFmt.format(c.population)} (${c.populationYear})` : "—",
    ],
    ["Country code", c.cca3],
  ];

  const dl = el("dl", { class: "facts" });
  for (const [label, value] of rows) {
    dl.append(el("dt", {}, label), el("dd", {}, value));
  }

  const content = el("div", { class: "dialog-content" });
  content.append(el("h2", { id: "details-title" }, c.name.common), dl);

  els.dialogBody.replaceChildren(
    el("img", { class: "flag-large", src: c.flags?.png || "", alt: c.flags?.alt || `Flag of ${c.name.common}` }),
    content
  );
  els.dialog.showModal();
}

/* ---------- Controls ---------- */
function populateRegions(countries) {
  const regions = [...new Set(countries.map((c) => c.region).filter(Boolean))].sort();
  els.region.replaceChildren(el("option", { value: "all" }, "All regions"));
  for (const r of regions) els.region.append(el("option", { value: r }, r));
  els.region.value = state.region;
}

function resetFilters() {
  els.search.value = "";
  els.region.value = "all";
  setState({ query: "", region: "all" });
}

els.search.addEventListener("input", (e) => setState({ query: e.target.value }));
els.region.addEventListener("change", (e) => setState({ region: e.target.value }));
els.sort.addEventListener("change", (e) => setState({ sort: e.target.value }));
els.refresh.addEventListener("click", loadCountries);
els.dialogClose.addEventListener("click", () => els.dialog.close());
// Clicking the dimmed backdrop closes the dialog.
els.dialog.addEventListener("click", (e) => {
  if (e.target === els.dialog) els.dialog.close();
});

/* ---------- Utility ---------- */
// Small element builder. Uses textContent, so API data is never parsed as HTML.
function el(tag, attrs = {}, text) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

/* ---------- Start ---------- */
loadCountries();