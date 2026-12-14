/* Arcanum - part 1 of 4: functions. Loaded by index.html in order: app1.js, app2.js, app3.js, app.js */


/* JavaScript -> Android network request */
function nativeFetch(url) {
  return new Promise((resolve, reject) => {
    const id = "r" + (++seq);

    const timer = setTimeout(() => {
      delete cb[id];
      reject(new Error("Request timeout"));
    }, 12000);

    cb[id] = {
      resolve: v => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: e => {
        clearTimeout(timer);
        reject(e);
      }
    };

    try {
      if (!window.Android || !Android.fetch) {
        clearTimeout(timer);
        delete cb[id];
        reject(new Error("Android network bridge unavailable"));
        return;
      }

      Android.fetch(url, id);
    } catch (e) {
      clearTimeout(timer);
      delete cb[id];
      reject(e);
    }
  });
}

/* NSE dates look like "16-Jan-2025 20:20:21" or "16-Jan-2025",
   which the WebView's Date parser handles inconsistently. */
function parseNseDate(s) {
  if (!s) return null;

  const m = String(s).match(
    /^(\d{1,2})-([A-Za-z]{3})-(\d{4})(?:\s+(\d{1,2}):(\d{2}):(\d{2}))?/
  );

  if (!m) return null;

  const mon = NSE_MONTHS[m[2]];
  if (mon == null) return null;

  return new Date(
    +m[3], mon, +m[1],
    +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)
  );
}

function isBlockedAggregator(url, title) {
  const t = (title || "").toLowerCase();

  if (AGGREGATOR_BLOCKLIST.some(d =>
    t.endsWith("- " + d.split(".")[0]) || t.includes(d)
  )) return true;

  if (!url) return false;

  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return AGGREGATOR_BLOCKLIST.some(d => host === d || host.endsWith("." + d));
  } catch (e) {
    return false;
  }
}

/* Strip tracking params and trailing slash so the same article linked
   two different ways still dedupes as one item. */
function normalizeUrl(url) {
  if (!url) return "";
  try {
    const u = new URL(url);
    u.hash = "";
    const kept = [...u.searchParams.entries()].filter(
      ([k]) => !["utm_source", "utm_medium", "utm_campaign", "utm_content"].includes(k)
    );
    u.search = new URLSearchParams(kept).toString();
    return u.toString().replace(/\/$/, "");
  } catch (e) {
    return url;
  }
}

function hashCode(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) - h) + str.charCodeAt(i);
    h |= 0;
  }
  return h;
}

/* Combines a normalized link with a hash of the headline, so the same
   story from two feeds (even with slightly different query params on
   the link) collapses to one dedup key. */
function dedupKey(item) {
  if (item.link) {
    const titleHash = Math.abs(hashCode(item.headline || "")) % 1000000;
    return normalizeUrl(item.link) + "_" + titleHash;
  }
  return item.id || (item.headline + "_" + item.company);
}

function itemTime(x) {
  return parseStampIst(x?.date).ts || 0;
}

function withinWindow(x, bucket) {
  const t = itemTime(x);
  if (!t) return false;
  const daysAgo = (Date.now() - t) / 86400000;
  const maxDays = DAYS_TO_KEEP[bucket] ?? 30;
  return daysAgo >= -1 && daysAgo <= maxDays;
}

function capRecent(items, bucket) {
  const filtered = bucket
    ? items.filter(x => withinWindow(x, bucket))
    : items;

  return [...filtered]
    .sort((a, b) => itemTime(b) - itemTime(a))
    .slice(0, MAX_PER_BUCKET);
}

function storyTokens(text) {
  return new Set(
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9.%\s]/g, " ")
      .split(/\s+/)
      .map(w => w.replace(/^\.+|\.+$/g, ""))
      .filter(w => w.length >= 2 && !STORY_STOP.has(w))
  );
}

function headlineTokens(x) {
  let t = storyTokenCache.get(x);
  if (!t) {
    t = storyTokens(x.headline);
    storyTokenCache.set(x, t);
  }
  return t;
}

function jaccard(a, b) {
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const union = a.size + b.size - inter;
  return { inter, score: union ? inter / union : 0 };
}

function quarterOf(h) {
  let m = h.match(/\bQ\s?([1-4])\b/i) || h.match(/\bQ([1-4])\s?FY\d{2}\b/i);
  if (m) return "q" + m[1];
  m = h.match(/\b(first|second|third|fourth)[\s-]quarter\b/i);
  return m ? "q" + { first: 1, second: 2, third: 3, fourth: 4 }[m[1].toLowerCase()] : null;
}

function topicOf(x) {
  const h = x.headline || "";
  if (x.type === "results" || quarterOf(h) || /\b(results?|net profit|net loss|earnings)\b/i.test(h)) return "results";
  if (/\bdividend\b/i.test(h)) return "dividend";
  if (/\bbonus\b/i.test(h)) return "bonus";
  if (/\bsplit\b/i.test(h)) return "split";
  if (/\bbuy-?back\b/i.test(h)) return "buyback";
  if (/\brights issue\b/i.test(h)) return "rights";
  if (dealKind(h)) return "deal";
  return null;
}

/* Who the story is about: NSE items carry the symbol/company; for news it is
   the words in front of "Q2 results" / "dividend" etc. */
function storySubject(x) {
  if (x.symbol) return [...new Set([...storyTokens(x.symbol), ...storyTokens(x.company || "")])];
  const h = x.headline || "";
  const m = h.match(/\bQ\s?[1-4]\b|\bQ[1-4]\s?FY\d{2}\b|\b(?:first|second|third|fourth)[\s-]quarter\b|\bresults?\b|\bnet profit\b|\bnet loss\b|\bearnings\b|\bdividend\b|\bbonus\b|\bsplit\b|\bbuy-?back\b|\brights issue\b/i);
  if (!m) return null;
  const before = h.slice(0, m.index).split(/[:|\u2014\u2013]|\s-\s/).pop();
  let toks = [...storyTokens(before.replace(/\b(?:fy\s?\d{2,4}|preview|review|live)\b/gi, " "))];
  // "Q2 Results Live: TCS posts ..." - the company is the first word after the colon.
  if (!toks.length && h.includes(":")) toks = [...storyTokens(h.split(":").slice(1).join(" "))].slice(0, 1);
  return toks.length ? toks : null;
}

function sameSubject(a, b) {
  /* One side has a distinguishing word the other lacks (SBI vs SBI Life, ITC vs ITC Hotels). */
  const conflict = (x, y) => x.slice(0, 3).some(t => STORY_DISTINCT.has(t) && !y.includes(t));
  if (conflict(a, b) || conflict(b, a)) return false;
  /* Same leading name ("ITC announces..." / "ITC declares...") is the same company,
     unless that first word is shared by many companies (Tata, Bajaj, HDFC...). */
  if (a[0] === b[0] && !STORY_GENERIC_FIRST.has(a[0])) return true;
  const A = new Set(a), B = new Set(b);
  const [s, l] = A.size <= B.size ? [A, B] : [B, A];
  if (![...s].every(t => l.has(t))) return false;
  if (s.size === l.size) return true;
  if (l.size > 6) return false;
  return [...l].filter(t => !s.has(t)).every(t => !STORY_DISTINCT.has(t));
}

/* An NSE record names the company by symbol; a headline may only say "TCS". */
function nseMentions(nse, other) {
  const toks = headlineTokens(other);
  const sym = (nse.symbol || "").toLowerCase();
  const company = [...storyTokens(nse.company || "")].filter(t => t !== sym);
  let hit = sym.length >= 3 && toks.has(sym);
  if (!hit) {
    const n = company.filter(t => toks.has(t)).length;
    hit = company.length >= 2 ? n >= 2 : company.length === 1 && n === 1;
  }
  if (!hit) return false;
  /* "ITC Hotels Q2 results" is not "ITC Q2 results". */
  const subj = storySubject(other);
  const known = new Set([sym, ...company]);
  return !(subj && [...subj].some(t => STORY_DISTINCT.has(t) && !known.has(t)));
}

function sameStory(x, y) {
  const tx = itemTime(x), ty = itemTime(y);
  if (tx && ty && Math.abs(tx - ty) > 72 * 3600000) return false;

  /* Results for different quarters are never the same story. */
  const qx = quarterOf(x.headline || ""), qy = quarterOf(y.headline || "");
  if (qx && qy && qx !== qy) return false;

  const topic = topicOf(x);
  if (topic === "deal" && topicOf(y) === "deal") {
    /* Who bought or sold decides it, never the company name alone; only the same parties merge. */
    const sa = dealSide(x.headline), sb = dealSide(y.headline);
    if (sa && sb && sa !== sb) return false;
    const ka = dealKind(x.headline), kb = dealKind(y.headline);
    if (ka && kb && ka !== kb && ka !== "stake" && kb !== "stake") return false;
    const ea = dealEntities(x.headline), eb = dealEntities(y.headline);
    if (ea.size && eb.size) {
      const [sm, lg] = ea.size <= eb.size ? [ea, eb] : [eb, ea];
      return [...sm].every(t => lg.has(t)) && (sm.size === lg.size || sm.size >= 2);
    }
  } else if (topic && topic === topicOf(y)) {
    if (x.symbol && !y.symbol) {
      if (nseMentions(x, y)) return true;
    } else if (y.symbol && !x.symbol) {
      if (nseMentions(y, x)) return true;
    } else {
      const sx = storySubject(x), sy = storySubject(y);
      /* When both headlines name their company, that decides it - agree: same story,
         disagree: different stories, however alike the rest of the wording is. */
      if (sx && sy) return sameSubject(sx, sy);
    }
  }
  /* Same wording (syndicated copy). */
  const { inter, score } = jaccard(headlineTokens(x), headlineTokens(y));
  return inter >= 3 && score >= 0.6;
}

function storyRank(x) {
  if (x.pub === "NSE") return 0;
  const p = String(x.pub || "").toLowerCase();
  return TRUSTED_PUBLISHERS.some(t => p.includes(t)) ? 1 : 2;
}

function dedupeStories(items) {
  const ranked = [...items].sort((a, b) => storyRank(a) - storyRank(b) || itemTime(a) - itemTime(b));
  const clusters = [];
  for (const it of ranked) {
    const home = clusters.find(c => sameStory(c.rep, it));
    if (home) home.others.push(it);
    else clusters.push({ rep: it, others: [] });
  }
  return clusters.map(({ rep, others }) => {
    if (!others.length) return rep;
    /* A story that is a result anywhere belongs on the Results tab. */
    let type = rep.type;
    for (const o of others) if ((TYPE_STRENGTH[o.type] || 0) > (TYPE_STRENGTH[type] || 0)) type = o.type;
    const seen = new Set([rep.pub]);
    const also = [];
    for (const o of [...others].sort((a, b) => itemTime(a) - itemTime(b))) {
      if (seen.has(o.pub)) continue;
      seen.add(o.pub);
      also.push({ pub: o.pub, link: o.link });
    }
    return { ...rep, type, alsoCovered: also.slice(0, 8) };
  });
}

/* Google News appends " - Publisher" to every headline: split it off so cards
   show the real publisher (and so "Also reported by" can name it). */
function splitPublisher(x) {
  if (x.symbol) return { ...x, pub: "NSE" };
  const m = String(x.headline || "").match(/^(.*\S)\s+[-\u2013|]\s+([^-\u2013|\d]{2,40})$/);
  if (m && (x.company === "Google News" || x.company === "")) {
    return { ...x, headline: m[1], company: m[2].trim(), pub: m[2].trim() };
  }
  return { ...x, pub: x.company || "" };
}

/* Fold the same story across Results, Actions and News (Filings and Firms
   are separate lists and are left alone). */
function foldStories(data) {
  const buckets = ["results", "actions", "deals", "news"];
  const pool = [];

  for (const bucket of buckets) {
    for (const x of data[bucket] || []) {
      if (x.official) continue; /* official NSE deal rows are structured records: never folded */
      pool.push(splitPublisher({ ...x, type: bucket }));
    }
  }

  const stories = dedupeStories(pool);
  for (const bucket of buckets) {
    data[bucket] = capRecent(stories.filter(s => s.type === bucket));
  }
}

function alsoLine(x) {
  const also = x.alsoCovered || [];
  if (!also.length) return "";
  const shown = also.slice(0, 4);
  const names = shown
    .map(o => o.link
      ? `<span class="also-src" data-link="${esc(o.link)}">${esc(o.pub || "source")}</span>`
      : esc(o.pub || "source"))
    .join(" \u00b7 ");
  const extra = also.length - shown.length;
  return `<div class="also">Also reported by ${names}${extra > 0 ? ` +${extra} more` : ""}</div>`;
}
/* ===== end of v1.5 block ===== */

/* ===== search across ALL tabs + exact time (v1.5) ===== */

/* NSE dates carry no time zone - they are India time. Parse them as IST so the
   shown time is right whatever zone the phone is set to. */
function parseStampIst(input) {
  const s = String(input || "").trim();
  if (!s) return { ts: 0, hasTime: false };
  let m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s,]+(\d{4})(?:[\sT,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m && NSE_MONTHS[m[2][0].toUpperCase() + m[2].slice(1, 3).toLowerCase()] != null) {
    const mon = NSE_MONTHS[m[2][0].toUpperCase() + m[2].slice(1, 3).toLowerCase()];
    const hasTime = m[4] !== undefined;
    const utc = Date.UTC(+m[3], mon, +m[1], hasTime ? +m[4] : 0, hasTime ? +m[5] : 0, hasTime && m[6] ? +m[6] : 0);
    return { ts: utc - 330 * 60000, hasTime };
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const hasTime = m[4] !== undefined;
    const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], hasTime ? +m[4] : 0, hasTime ? +m[5] : 0, hasTime && m[6] ? +m[6] : 0);
    return { ts: utc - 330 * 60000, hasTime };
  }
  const d = new Date(s); /* RSS pubDate / ISO strings carry their own zone */
  return isNaN(d.getTime()) ? { ts: 0, hasTime: false } : { ts: d.getTime(), hasTime: /\d{1,2}:\d{2}/.test(s) };
}

function fmtWhen(d) {
  if (!d) return "";
  const { ts, hasTime } = parseStampIst(d);
  if (!ts) return String(d);
  const base = { timeZone: "Asia/Kolkata", day: "2-digit", month: "short" };
  if (!hasTime) return new Date(ts).toLocaleDateString("en-IN", { ...base, year: "numeric" });
  return new Date(ts).toLocaleString("en-IN", { ...base, hour: "numeric", minute: "2-digit", hour12: true }) + " IST";
}

function isPaywalledPublisher(pub) {
  const p = String(pub || "").toLowerCase();
  return PAYWALLED_PUBLISHERS.some(n => p.includes(n));
}

/* Rows that are not stories at all: broken template output, and "Ltd. Share Price Live Today" quote pages. */
function isJunkHeadline(h) {
  const t = String(h || "");
  return /\bundefined\b/i.test(t) ||
    /\bshare price live today\b/i.test(t) ||
    /\b(ltd\.?|limited)\s+(share|stock)\s+price\b/i.test(t);
}

function looksLikeResults(h) {
  return /\b(results?|net profit|net loss|profit after tax|earnings|quarterly|consolidated profit|standalone profit)\b|\bQ[1-4]\b|\bQ[1-4]\s?FY\s?\d{2}\b|\b[HF][12]\s?FY\s?\d{2}\b/i.test(h);
}

/* Which corporate action(s) a headline is about. Three or more kinds = a roundup ("Bonus, splits & dividends: 19 stocks"). */
function actionKinds(h) {
  const t = String(h || "");
  const k = [];
  if (/\bdividends?\b|\bex-dividend\b/i.test(t)) k.push("dividend");
  if (/\bbonus (issue|share|debenture)s?\b|\b\d{1,2}\s?:\s?\d{1,2}\s+bonus\b|\bbonus\s+\d{1,2}\s?:\s?\d{1,2}\b|\bbonus\b(?=.*\b(record date|ex-date|ratio)\b)/i.test(t)) k.push("bonus");
  if (/\b(stock|share|face[- ]value)\s+splits?\b|\bsub-?division\b/i.test(t)) k.push("split");
  if (/\bbuy-?\s?backs?\b/i.test(t)) k.push("buyback");
  if (/\brights issue\b|\brights entitlement\b|^rights\b/i.test(t)) k.push("rights");
  if (/\b(demerger|merger|amalgamation|spin-?off|delisting|capital reduction|scheme of arrangement)\b/i.test(t)) k.push("other");
  return k.length >= 3 ? ["roundup"] : k;
}

/* Block / bulk deals and big stake moves reported in the news. */
function dealKind(h) {
  const t = String(h || "");
  if (/\bblock deals?\b/i.test(t)) return "block";
  if (/\bbulk deals?\b/i.test(t)) return "bulk";
  const pct = "(?:\\d+(?:\\.\\d+)?%\\s+)?";
  if (new RegExp(`\\b(stake sale|sells? ${pct}stake|buys? ${pct}stake|picks? up ${pct}stake|acquires? ${pct}stake|raises? stake|cuts? stake|pares? stake|offloads?|exits?|divests?)\\b`, "i").test(t) && /\b(stake|shares?)\b/i.test(t)) return "stake";
  if (/\binvests? (?:rs\.?|\u20b9|inr)\s?[\d,.]+\s?(?:crore|cr|lakh crore|bn|billion)/i.test(t)) return "stake";
  return null;
}

/* BUY / SELL from the verbs in a deal headline ("" when it is unclear or mixed). */
function dealSide(h) {
  const t = String(h || "");
  const sell = /\b(sells?|sold|offloads?|exits?|dumps?|pares?|cuts? stake|stake sale|divests?|sheds?)\b/i.test(t);
  const buy = /\b(buys?|bought|acquires?|picks? up|raises? stake|invests?|infuses?|snaps? up|scoops? up)\b/i.test(t);
  return sell && !buy ? "SELL" : buy && !sell ? "BUY" : "";
}

function dealEntities(h) {
  return new Set([...storyTokens(h)].filter(t => !DEAL_VOCAB.has(t) && !/\d/.test(t)));
}

/* Results belong to the reporting season of the day they are published: Oct-Dec = Q2, Jan-Mar = Q3,
   Apr-Jun = Q4 (and the full year), Jul-Sep = Q1. A headline naming a different quarter - or an older
   financial year - is a PREVIOUS season's story, never "the latest results". No quarter named = kept. */
function resultsQuarterOk(h, ts) {
  if (!ts) return true;
  const text = String(h || "");
  let q = null;
  let m = text.match(/\bQ\s?([1-4])\b/i) || text.match(/\bQ([1-4])\s?FY/i);
  if (m) {
    q = +m[1];
  } else {
    m = text.match(/\b(first|second|third|fourth)[\s-]quarter\b/i);
    if (m) q = { first: 1, second: 2, third: 3, fourth: 4 }[m[1].toLowerCase()];
  }
  if (q === null) return true;

  const d = new Date(ts + 19800000);
  const month = d.getUTCMonth();
  const year = d.getUTCFullYear();
  const expected = month <= 2 ? { q: 3, fye: year }
    : month <= 5 ? { q: 4, fye: year }
    : month <= 8 ? { q: 1, fye: year + 1 }
    : { q: 2, fye: year + 1 };

  if (q !== expected.q) return false;

  const fy = text.match(/\bFY\s?(\d{2}|\d{4})\b/i);
  if (fy) {
    let fye = +fy[1];
    if (fye < 100) fye += 2000;
    if (fye !== expected.fye) return false;
  }
  return true;
}

/* Which tab a news headline belongs on: Results > Actions > Deals > News. */
function classifyStory(h) {
  if (PREVIEW_RE.test(h)) return "news";
  if (MACRO_RE.test(h)) return "news";
  if (looksLikeResults(h)) return "results";
  if (actionKinds(h).length) return "actions";
  if (dealKind(h)) return "deals";
  return "news";
}

/* Midnight India time for day/month, using the year that lands closest to refTs. */
function qIstDayTs(day, mon, refTs) {
  if (!(day >= 1 && day <= 31) || mon === undefined) return 0;
  const refYear = new Date(refTs + 19800000).getUTCFullYear();
  let best = null;
  for (const y of [refYear - 1, refYear, refYear + 1]) {
    const ts = Date.UTC(y, mon, day) - 19800000;
    if (best === null || Math.abs(ts - refTs) < Math.abs(best - refTs)) best = ts;
  }
  return best;
}

/* A weekly roundup ("From June 29-July 3: ...") republished months later by a feed with a fresh
   timestamp: its date range ended long before the item's own date, so it is stale. */
function staleRoundup(h, ts) {
  if (!ts) return false;
  const M = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
  const m = String(h || "").match(new RegExp(`${M}\\.?\\s*(\\d{1,2})\\s*(?:-|\u2013|to)\\s*(?:${M}\\.?\\s*)?(\\d{1,2})\\b`, "i"));
  if (!m) return false;
  const endMon = Q_MONTHS[(m[3] || m[1]).slice(0, 3).toLowerCase()];
  const endTs = qIstDayTs(+m[4], endMon, ts);
  return endTs > 0 && endTs < ts - 14 * 86400000;
}

/* YYYY-MM-DD of an instant in India time (works whatever zone the device is set to). */
function istDayKey(ts) {
  return new Date(ts + 19800000).toISOString().slice(0, 10);
}
/* ===== end of quality rules ===== */


/* ===== Block / bulk deals (official NSE data) =====
   NSE publishes every bulk and block deal after the market closes: date, symbol, client, buy/sell,
   quantity and weighted-average price - a DATE, never a time of day. This turns that list into cards:
   rows for the same client, side and kind on the same day are summed (quantity added, price averaged
   by quantity) so one client shows up once, and the deal value is worked out from quantity x price. */

function fmtQtyIN(n) {
  if (n >= 1e7) return (n / 1e7).toFixed(2).replace(/\.?0+$/, "") + " crore";
  if (n >= 1e5) return (n / 1e5).toFixed(2).replace(/\.?0+$/, "") + " lakh";
  return Math.round(n).toLocaleString("en-IN");
}

/* value in rupees -> "₹112.4 Cr" / "₹45.2 lakh" */
function fmtValueIN(rupees) {
  const cr = rupees / 1e7;
  if (cr >= 100) return "\u20b9" + Number(cr.toFixed(1)).toLocaleString("en-IN") + " Cr";
  if (cr >= 1) return "\u20b9" + cr.toFixed(2).replace(/\.?0+$/, "") + " Cr";
  return "\u20b9" + (rupees / 1e5).toFixed(1).replace(/\.0$/, "") + " lakh";
}

function dealNumber(v) {
  const n = Number(String(v ?? "").replace(/[,\s]/g, ""));
  return isFinite(n) ? n : 0;
}

function parseLargeDeals(json, parseTs) {
  const groups = [];
  if (Array.isArray(json)) groups.push(["", json]);
  else for (const [k, v] of Object.entries(json || {})) if (Array.isArray(v)) groups.push([k, v]);

  const merged = new Map();
  for (const [key, rows] of groups) {
    if (/short/i.test(key)) continue; /* short-selling disclosures are a different thing */
    for (const r of rows) {
      const symbol = String(r.symbol || r.Symbol || "").trim();
      const side = /^b/i.test(String(r.buySell || r.buy_sell || r["Buy/Sell"] || "")) ? "BUY" : /^s/i.test(String(r.buySell || r.buy_sell || r["Buy/Sell"] || "")) ? "SELL" : "";
      const qty = dealNumber(r.qty ?? r.quantity ?? r["Quantity Traded"]);
      const price = dealNumber(r.watp ?? r.price ?? r["Trade Price / Wght. Avg. Price"]);
      const client = String(r.clientName || r.client || r["Client Name"] || "").trim();
      const dateStr = String(r.date || r.Date || "").trim();
      if (!symbol || !side || !qty || !client || !dateStr) continue;
      const kind = /block/i.test(key) ? "block" : /bulk/i.test(key) ? "bulk" : /block/i.test(String(r.dealType || "")) ? "block" : "bulk";
      const k = [dateStr, symbol, client.toLowerCase(), side, kind].join("|");
      const m = merged.get(k) || { dateStr, symbol, side, kind, client, company: String(r.name || r.securityName || "").trim(), qty: 0, value: 0, remarks: String(r.remarks || "").trim() };
      m.qty += qty;
      m.value += qty * price;
      merged.set(k, m);
    }
  }

  const out = [];
  for (const m of merged.values()) {
    const ts = parseTs(m.dateStr);
    if (!ts) continue;
    const price = m.value / m.qty;
    const company = m.company || m.symbol;
    out.push({
      id: `deal-${m.dateStr}-${m.symbol}-${m.client.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 24)}-${m.side}-${m.kind}`,
      type: "deals",
      official: true,
      dealType: m.kind,
      side: m.side,
      symbol: m.symbol,
      company,
      client: m.client,
      qty: m.qty,
      price,
      valueCr: m.value / 1e7,
      source: "NSE",
      headline: `${m.client} ${m.side === "BUY" ? "buys" : "sells"} ${fmtQtyIN(m.qty)} shares of ${company}`,
      detail: /^-?$/.test(m.remarks) ? "" : m.remarks,
      chips: [
        { k: m.side.toLowerCase(), t: m.side },
        { k: "kind", t: m.kind.toUpperCase() + " DEAL" },
        { k: "val", t: fmtValueIN(m.value) },
        { k: "px", t: "@ \u20b9" + price.toFixed(2) }
      ],
      date: new Date(ts).toISOString(),
      ts,
      hasTime: false,
      link: "https://www.nseindia.com/get-quotes/equity?symbol=" + encodeURIComponent(m.symbol)
    });
  }
  return out.sort((a, b) => b.valueCr - a.valueCr);
}

function isoOrEmpty(ts) {
  return ts ? new Date(ts).toISOString() : "";
}

function ipoStageFromText(text) {
  const t = text.toLowerCase();
  const futureList = /(?:to|will|set to|likely to|expected to)\s+list|listing date|ahead of (?:its )?listing/.test(t);
  const listedNow =
    /\b(?:lists?|listed|listing)\s+(?:at|with|on debut|today|day|gains?|premium|discount|flat)|\bdebut(?:s|ed)?\b|makes? (?:a )?(?:stock market |market )?debut|listing (?:gains?|day)|shares? (?:jump|surge|soar|fall|slump|tank|plunge)/.test(
      t
    );
  const openNow =
    /(?:opens?|open)\s+(?:today|tomorrow|for subscription)|subscription\s+(?:status|day|opens?|closes?|live)|day\s*[1-3]\b|subscribed\s+[\d.]+\s*(?:x|times)|last day to (?:apply|subscribe|bid)|closes?\s+(?:today|tomorrow)|bidding (?:starts|begins|opens)/.test(
      t
    );
  const awaiting = futureList || /allotment/.test(t);
  const upcoming =
    /upcoming|to open|will open|opens? on|set to open|price band (?:announced|fixed|set)|anchor|\brhp\b|\bdrhp\b|sebi (?:nod|approval)|to hit (?:dalal|the) street|launch/.test(
      t
    );
  if (listedNow && !futureList) return "listed";
  if (openNow) return "open";
  if (awaiting) return "awaiting";
  if (upcoming) return "upcoming";
  return null;
}

function cleanIpoName(before) {
  let n = before.split(/[:|?—–]|\s-\s/).pop().trim();
  let prev;
  do {
    prev = n;
    n = n.replace(NAME_STOP_PREFIX, "").trim();
  } while (n !== prev);
  return n.replace(/[,\s]+$/, "");
}

function validIpoName(name) {
  const words = name.split(/\s+/).filter(Boolean);
  if (!name || name.length < 2 || name.length > 60 || words.length > 7) return false;
  if (!/^[A-Z0-9]/.test(name) || !/[A-Za-z]/.test(name)) return false;
  return !NAME_BLACKLIST.has(name.toLowerCase());
}

function ipoCompanyFromTitle(title) {
  const t = title.replace(/\s+/g, " ").trim();
  // Roundup headlines name no single company — skip them rather than invent one.
  if (/\bIPOs\b|this week|next week|calendar|stocks to watch|top \d+|list of|upcoming ipos/i.test(t)) return "";

  const candidates = [];
  // "ABC Ltd shares list at 12% premium over IPO price" — the name sits in front of "shares list".
  const lm = t.match(/^(.+?)\s+(?:shares|stock)\s+(?:list|make|debut|open|jump|surge|soar|fall|slump|tank|plunge|settle)/i);
  if (lm) candidates.push(cleanIpoName(lm[1]));
  // "ABC Ltd IPO opens today" — the name sits in front of the word IPO.
  const re = /\b(?:IPO|public issue|FPO)\b/gi;
  let m;
  while ((m = re.exec(t)) !== null) {
    if (m.index > 0) candidates.push(cleanIpoName(t.slice(0, m.index)));
  }
  return candidates.find(validIpoName) || "";
}

function ipoNameKey(name) {
  return name
    .toLowerCase()
    .replace(/\b(limited|ltd|pvt|private|the)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

// Midnight IST for day/month, choosing the year that lands closest to the reference time.
function istDayTs(day, mon, refTs) {
  if (!(day >= 1 && day <= 31) || mon === undefined) return 0;
  const refYear = new Date(refTs + IST_OFFSET_MS).getUTCFullYear();
  let best = null;
  for (const y of [refYear - 1, refYear, refYear + 1]) {
    const ts = Date.UTC(y, mon, day) - IST_OFFSET_MS;
    if (best === null || Math.abs(ts - refTs) < Math.abs(best - refTs)) best = ts;
  }
  return best;
}