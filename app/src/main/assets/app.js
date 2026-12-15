/* Arcanum - part 4 of 4: start-up (runs last). Loaded by index.html in order: app1.js, app2.js, app3.js, app.js */
const state = {
  tab: "results",
  q: "",
  watch: JSON.parse(localStorage.getItem("arcanum_watch") || "[]"),
  open: new Set(),
  shown: 60,
  sub: { actions: "all", deals: "all" },
  dateSel: {},
  ipoFilter: "all",
  older: false,
  dealsStatus: { official: 0, error: null },
  symUpdates: {},
  symNames: {},
  newIds: new Set(),
  data: {
    results: [],
    actions: [],
    deals: [],
    filings: [],
    news: [],
    ipo: [],
    firms: []
  },
  ts: 0
};

const $ = id => document.getElementById(id);

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
}[c]));

const cb = {};
let seq = 0;

/* Android -> JavaScript callback */
window.nativeResult = (id, payload, ok) => {
  const x = cb[id];
  if (!x) return;

  delete cb[id];

  if (ok) {
    x.resolve(payload);
  } else {
    x.reject(new Error(payload || "Network request failed"));
  }
};

const NSE_MONTHS = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11
};

/* Some sites auto-republish old corporate news with a fresh timestamp on
   every crawl - the date looks "today" but the underlying news is stale.
   Block by domain/title-suffix instead, since date filtering alone can't
   catch these. */
const AGGREGATOR_BLOCKLIST = [
  "scanx.trade", "univest.in", "tipranks.com",
  "simplywall.st", "marketbeat.com", "stockanalysis.com"
];

const MAX_PER_BUCKET = 150;

/* However wide the fetch window was, don't actually show anything older
   than this per tab - a stray old-dated item from a supplement feed
   shouldn't sit at the bottom of "latest" results. */
/* What is KEPT in memory (the "older" view); what is SHOWN by default is narrower - see AGE_DAYS. */
const DAYS_TO_KEEP = { results: 45, actions: 30, deals: 14, filings: 30, news: 7, firms: 14 };

/* ===== One entry per story (v1.5) =====
   The same result ("TCS Q2") is reported by a dozen sites in different words.
   foldStories() folds those into ONE card - NSE's own record if there is one,
   otherwise the most trusted publisher - and alsoLine() shows the others as a
   small "Also reported by ..." line, so nothing repeats and nothing is lost. */

const STORY_STOP = new Set([
  "the", "and", "for", "with", "from", "that", "this", "are", "was", "has", "have", "will", "its", "into",
  "over", "after", "amid", "says", "said", "new", "live", "today", "update", "updates", "stock", "stocks",
  "share", "shares", "price", "check", "here", "how", "why", "what", "key", "news", "report", "reports",
  "market", "markets", "limited", "ltd", "pvt", "private", "corporation", "co", "inc", "fy"
]);
/* If the longer name has one of these extra words it is a different company (SBI vs SBI Life). */
const STORY_DISTINCT = new Set([
  "life", "insurance", "general", "cards", "mutual", "fund", "amc", "securities",
  "capital", "housing", "small", "hotels", "finance", "infra", "retail"
]);
/* First words shared by many unrelated companies - for these the whole name must match. */
const STORY_GENERIC_FIRST = new Set([
  "tata", "bajaj", "hdfc", "icici", "sbi", "adani", "birla", "mahindra", "bharat", "indian", "india",
  "state", "national", "hindustan", "larsen", "jsw", "reliance", "aditya", "kotak", "axis", "power", "coal", "bank"
]);
const TRUSTED_PUBLISHERS = [
  "economic times", "moneycontrol", "mint", "livemint", "business standard", "reuters", "businessline",
  "cnbc", "ndtv profit", "financial express", "bloomberg", "the hindu", "hindustan times"
];
const TYPE_STRENGTH = { results: 3, actions: 2, deals: 1, filings: 1, news: 0 };
const storyTokenCache = new WeakMap();
/* ===== end of v1.5 additions ===== */

/* ===== Quality rules (v2.1) =====
   Shared by the extension and the app so both behave identically.
   Everything here exists for one reason: in stock-market data a wrong or stale
   entry is worse than a missing one, so questionable items are dropped or
   moved out of Results/Actions rather than shown. */

/* Publishers that put articles behind a login or subscription. Matched against the publisher name.
   Paywall policies change - add or remove names here as you find them. */
const PAYWALLED_PUBLISHERS = [
  "kalkine", "business standard", "businessline", "bloomberg", "financial times", "wall street journal",
  "wsj", "barron", "the economist", "seeking alpha", "equitymaster", "value research", "morningstar",
  "marketscreener", "trendlyne", "stockedge", "et prime", "etprime", "moneycontrol pro"
];

/* "What to expect" pieces are not results yet. */
const PREVIEW_RE = /\b(preview|what to expect|what to watch|to announce (?:its )?(?:q[1-4] )?results|board meeting|results calendar|earnings calendar|to consider)\b/i;

/* Words that appear in any deal headline - what is left after removing them are the PARTIES
   (investor and company), which is what decides whether two headlines describe the same deal. */
const DEAL_VOCAB = new Set([
  "buys", "buy", "bought", "sells", "sell", "sold", "stake", "stakes", "block", "bulk", "deal", "deals", "via",
  "through", "promoter", "promoters", "offloads", "offload", "picks", "pick", "up", "acquires", "acquire",
  "raises", "raise", "cuts", "cut", "pares", "pare", "exits", "exit", "divests", "divest", "invests", "invest",
  "crore", "cr", "rs", "lakh", "worth", "in", "of", "at", "into", "open", "market", "sale", "fund", "funds",
  "mutual", "investor", "investors", "shares", "share", "per", "cent", "percent", "to", "by", "on", "as",
  "snaps", "scoops", "dumps", "sheds", "holding", "holdings", "equity", "co", "firm", "bn", "billion"
]);

/* Macro-economic releases mention quarters too ("Q2 GDP") but are not company results. */
const MACRO_RE = /\b(gdp|inflation|cpi|wpi|iip|pmi|trade deficit|fiscal deficit|current account)\b/i;

const Q_MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
/* ===== end of deals ===== */


/* ===== App glue (v2.1): shared constants, IPO + deals loading, filters, rendering helpers ===== */

const MONTH_IDX = Q_MONTHS;
const IST_OFFSET_MS = 330 * 60 * 1000;

const IPO_FEEDS = [
  gnews("IPO GMP today grey market premium when:3d"),
  gnews("IPO opens today subscription status price band India when:7d"),
  gnews("upcoming IPO to open price band India mainboard SME when:10d"),
  gnews("IPO allotment status listing date when:7d"),
  gnews("IPO shares list premium discount debut NSE BSE when:7d")
];

const IPO_RANK = { upcoming: 1, open: 2, awaiting: 3, listed: 4 };
const IPO_STAGE_BY_RANK = ["", "upcoming", "open", "awaiting", "listed"];
const MONTH_RE = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";

const NAME_STOP_PREFIX =
  /^(?:upcoming|new|latest|mainboard|main board|sme|ipo alert|ipo watch|ipo update|should you (?:subscribe|apply) (?:to|for)|subscribe to|apply for|last day to apply for|day\s*\d+|check|know|big|mega|rs\.?\s*[\d,.]+\s*(?:crore|cr)|₹\s*[\d,.]+\s*(?:crore|cr)|ahead of|before|why|how|is|are|should you)\b[:\s,-]*/i;
const NAME_BLACKLIST = new Set(["the", "this", "gmp", "gmp today", "sme", "upcoming", "ipo", "new", "mainboard"]);

/* ---------- filters: type tabs (Actions, Deals) and the date strip ---------- */

const KIND_LABELS = { all: "All", dividend: "Dividend", bonus: "Bonus", split: "Split", buyback: "Buyback", rights: "Rights", other: "Other" };
const DEAL_LABELS = { all: "All", block: "Block", bulk: "Bulk", buy: "Buy", sell: "Sell", news: "News" };

const SUBTABS = {
  actions: { labels: KIND_LABELS, keys: x => new Set(kindsOf(x)) },
  deals: { labels: DEAL_LABELS, keys: dealKeys }
};

/* How old an item may be before it is hidden. The default is the LATEST only; one tap shows older ones. */
const AGE_DAYS = {
  fresh: { results: 7, actions: 10, deals: 4, filings: 4, news: 1.5, firms: 3 },
  older: { results: 45, actions: 30, deals: 14, filings: 30, news: 7, firms: 14 }
};

/* ---------- IPO tab ---------- */

const IPO_STATUS_LABEL = { open: "OPEN", upcoming: "UPCOMING", awaiting: "AWAITING LISTING", listed: "LISTED" };
const IPO_SECTIONS = [
  ["open", "Open now"],
  ["upcoming", "Upcoming"],
  ["awaiting", "Closed \u00b7 awaiting listing"],
  ["listed", "Recently listed"]
];
const IPO_CHIP_LABEL = { all: "All", open: "Open", upcoming: "Upcoming", awaiting: "To list", listed: "Listed" };
const IPO_KIND_PREFIX = { open: "Opens ", close: "Closes ", list: "Lists ", listed: "Listed ", update: "Updated " };

/* Yahoo Finance */
const quoteCache = new Map();
const QUOTE_TTL = 60 * 1000;

/* The last good price per symbol, so a price never turns into a blank "Unavailable". */
const lastGoodQuote = new Map();

/* Supplementary market-news sources. If NSE itself is slow, blocked, or a
   company simply hasn't been picked up by NSE's feed yet, these often have
   it already - keeps results/actions from silently going empty. */
const GENERIC_FEEDS = [
  { url: "https://www.moneycontrol.com/rss/latestnews.xml", source: "Moneycontrol" },
  { url: "https://www.livemint.com/rss/markets", source: "LiveMint" },
  { url: "https://feeds.hindustantimes.com/HT-Business?format=xml", source: "Hindustan Times" }
];

/* Brokerage/analyst call tracking - the "Firms" tab. Scans the same
   market-news feeds for mentions of these firms' names. */
const WATCHED_FIRMS = [
  "Nomura", "Goldman Sachs", "Morgan Stanley", "JP Morgan", "JPMorgan",
  "HSBC", "UBS", "Credit Suisse", "Macquarie", "ICICI Securities",
  "Motilal Oswal", "Sharekhan", "Ventura Securities", "Prabhudas Lilladher",
  "Jefferies", "CLSA", "Kotak Institutional", "Citi", "Bernstein",
  "Emkay Global"
];

enrichPrices.run = 0;

/* One listener for the whole list, attached once. Re-attaching a
   listener per card on every render was part of the slowness. */
$("list").addEventListener("click", e => {
  const ipoChip = e.target.closest("[data-ipo]");
  if (ipoChip) {
    state.ipoFilter = ipoChip.dataset.ipo;
    render();
    return;
  }

  if (e.target.closest("#loadMore")) {
    state.shown += 60;
    render();
    return;
  }

  const star = e.target.closest("[data-star]");
  if (star) {
    e.stopPropagation();
    toggleWatch(star.dataset.star);
    return;
  }

  const link = e.target.closest("[data-link]");
  if (link) {
    e.stopPropagation();
    const u = link.dataset.link;
    if (u && window.Android?.openExternal) {
      Android.openExternal(u);
    }
    return;
  }

  const card = e.target.closest("[data-card]");
  if (!card) return;

  const id = card.dataset.card;

  if (state.open.has(id)) {
    state.open.delete(id);
  } else {
    state.open.add(id);
  }

  card.classList.toggle("open");

  const btn = card.querySelector("[data-toggle]");
  if (btn) {
    btn.textContent = state.open.has(id) ? "LESS" : "MORE";
  }
});

/* ---------- Watchlist: live price, latest updates, summary when added, alerts ---------- */

let toastTimer = null;

const SYMBOL_TTL = 8 * 60 * 1000;
const SEEN_KEY = "arcanum_seen";

$("watchRows").addEventListener("click", e => {
  const l = e.target.closest("[data-link]");
  if (l && l.dataset.link && window.Android?.openExternal) Android.openExternal(l.dataset.link);
});

/* UI */
$("subtabs").addEventListener("click", e => {
  const b = e.target.closest("[data-kind]");
  if (!b) return;
  state.sub[state.tab] = b.dataset.kind;
  state.shown = 60;
  render();
});

$("datebar").addEventListener("click", e => {
  if (e.target.closest("[data-older]")) {
    state.older = !state.older;
    state.shown = 60;
    render();
    return;
  }

  const b = e.target.closest("[data-date]");
  if (!b) return;
  state.dateSel[state.tab] = b.dataset.date;
  state.shown = 60;
  render();
});

$("tabs").addEventListener("click", e => {
  const b = e.target.closest("button");

  if (!b) return;

  state.tab = b.dataset.tab;
  state.shown = 60;

  render();
});

let searchTimer = null;

$("search").addEventListener("input", e => {
  state.q = e.target.value;
  state.shown = 60;

  /* Wait until typing pauses before re-rendering the whole list. */
  clearTimeout(searchTimer);
  searchTimer = setTimeout(render, 220);
});

$("clear").onclick = () => {
  $("search").value = "";
  state.q = "";
  render();
};

$("refresh").onclick = () => {
  loadFeed();
  checkWatchAlerts().catch(console.error);
};

$("addWatch").onclick = () => {
  const v = cleanSymbol($("watchInput").value);

  if (!v) return;

  if (!/^[A-Z0-9&\-^]{1,20}$/.test(v)) {
    toast("That doesn't look like a valid symbol (e.g. RELIANCE, M&M, BAJAJ-AUTO)");
    return;
  }

  if (state.watch.includes(v)) {
    toast(`${v} is already on your watchlist`);
    return;
  }

  state.watch.push(v);

  localStorage.setItem(
    "arcanum_watch",
    JSON.stringify(state.watch)
  );

  $("watchInput").value = "";

  syncWatchlistToNative();
  askNotificationPermission();

  render();

  onWatchAdded(v).catch(console.error);
};

$("watchInput").addEventListener(
  "keydown",
  e => {
    if (e.key === "Enter") {
      $("addWatch").click();
    }
  }
);

/* Start application */
try {
  const vs = document.querySelectorAll("footer span");
  if (vs.length > 1) {
    vs[vs.length - 1].textContent =
      "NSE + Google News + Yahoo Finance \u00b7 v2.3.0";
  }
} catch (e) {}

state.ts = Date.now();

render();

/* Keep Android's copy of the watchlist current, and ask for notification permission if there
   are already stocks being watched. */
syncWatchlistToNative();
if (state.watch.length) askNotificationPermission();

/* Tells index.html the script loaded completely. */
window.__arcanumReady = true;

loadFeed().then(() => checkWatchAlerts().catch(console.error)).catch(e => {
  console.error(e);
  $("status").textContent =
    "Unable to load live data. Tap refresh to try again.";
  render();
});

setInterval(() => {
  if (state.tab !== "watchlist") {
    loadFeed().catch(console.error);
  }

  checkWatchAlerts().catch(console.error);
}, 5 * 60 * 1000);