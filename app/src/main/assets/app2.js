/* Arcanum - part 2 of 4: functions. Loaded by index.html in order: app1.js, app2.js, app3.js, app.js */


function extractIpoDates(text, refTs) {
  const out = { open: 0, close: 0, list: 0 };
  const monIdx = (name) => MONTH_IDX[name.slice(0, 3).toLowerCase()];
  const t = text;

  // "Oct 8-10", "8-10 October": an opening/closing pair in one go.
  const ranges = [
    new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|–|to)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH_RE}`, "i"),
    new RegExp(`${MONTH_RE}\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|–|to)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*(?:%|crore|cr|lakh|rs))`, "i")
  ];
  for (let r = 0; r < ranges.length; r++) {
    const m = t.match(ranges[r]);
    if (!m) continue;
    const before = t.slice(Math.max(0, m.index - 40), m.index).toLowerCase();
    if (!/open|subscri|bid|between|from|ipo/.test(before + " ipo")) continue;
    const d1 = r === 0 ? +m[1] : +m[3];
    const d2 = r === 0 ? +m[2] : +m[4];
    const mon = monIdx(r === 0 ? m[3] : m[1]);
    if (d2 >= d1) {
      out.open = istDayTs(d1, mon, refTs);
      out.close = istDayTs(d2, mon, refTs);
    }
    break;
  }

  // Single dates, labelled by the nearest keyword in front of them.
  const dateRe = new RegExp(
    `(?:(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH_RE}|${MONTH_RE}\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?)`,
    "gi"
  );
  let m;
  let prevKind = "";
  let prevEnd = -1;
  while ((m = dateRe.exec(t)) !== null) {
    const day = m[1] ? +m[1] : +m[4];
    const mon = monIdx(m[1] ? m[2] : m[3]);
    const ts = istDayTs(day, mon, refTs);
    if (!ts) continue;
    const prefix = t.slice(Math.max(0, m.index - 28), m.index).toLowerCase();
    const gap = prevEnd >= 0 ? t.slice(prevEnd, m.index) : "";
    let kind = "";
    if (prevKind === "open" && /^\s*(?:-|–|to|and)\s*$/.test(gap)) kind = "close";
    else {
      const idx = { close: prefix.lastIndexOf("clos"), open: prefix.lastIndexOf("open"), list: prefix.lastIndexOf("list") };
      const best = Object.entries(idx).sort((a, b) => b[1] - a[1])[0];
      if (best[1] >= 0) kind = best[0];
    }
    if (kind && !out[kind]) out[kind] = ts;
    prevKind = kind;
    prevEnd = m.index + m[0].length;
  }
  return out;
}

function extractPriceBand(text) {
  let m = text.match(
    /price\s*band[^\d]{0,30}?(\d[\d,]*(?:\.\d+)?)\s*(?:-|–|to)\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)/i
  );
  if (m) {
    const lo = parseFloat(m[1].replace(/,/g, ""));
    const hi = parseFloat(m[2].replace(/,/g, ""));
    if (lo > 0 && hi >= lo) return { lo, hi };
  }
  m = text.match(/(?:issue|offer)\s*price[^\d]{0,20}(\d[\d,]*(?:\.\d+)?)/i);
  if (m) {
    const v = parseFloat(m[1].replace(/,/g, ""));
    if (v > 0) return { lo: v, hi: v };
  }
  return null;
}

// Returns { value, pct } — value in rupees per share when quoted that way, pct when quoted as %.
function extractGmp(text) {
  if (/\bGMP\b[^.]{0,15}\b(?:nil|zero|flat)\b/i.test(text)) return { value: 0, pct: null };
  const m = text.match(
    /(?:\bGMP\b|grey[\s-]*market(?:\s+premium)?)([^\d\n]{0,45}?)(-|−|–)?\s*(?:₹|rs\.?|inr)?\s*(-|−|–)?\s*(\d[\d,]*(?:\.\d+)?)(\s*%)?/i
  );
  if (!m) return null;
  let n = parseFloat(m[4].replace(/,/g, ""));
  if (!isFinite(n)) return null;
  if (m[2] || m[3] || /negative|discount|minus/i.test(m[1])) n = -Math.abs(n);
  return m[5] ? { value: null, pct: n } : { value: n, pct: null };
}

function aggregateIpo(rawItems) {
  const byKey = new Map();
  for (const it of rawItems) {
    const title = it.headline || "";
    if (!/\bIPO\b|public issue|\bFPO\b|\bdebut|shares? list/i.test(title)) continue;
    const name = ipoCompanyFromTitle(title);
    if (!name) continue;
    const key = ipoNameKey(name);
    if (key.length < 3) continue;

    let e = byKey.get(key);
    if (!e) {
      e = { key, company: name, rank: 0, gmp: null, gmpTs: 0, band: null, bandTs: 0, dates: { open: 0, close: 0, list: 0 }, dateTs: { open: 0, close: 0, list: 0 }, ts: 0, headlines: [] };
      byKey.set(key, e);
    }
    const ts = it.ts || 0;
    const stage = ipoStageFromText(title);
    if (stage) e.rank = Math.max(e.rank, IPO_RANK[stage]);

    const gmp = extractGmp(title);
    if (gmp && ts >= e.gmpTs) {
      e.gmp = gmp;
      e.gmpTs = ts;
    }
    const band = extractPriceBand(title);
    if (band && ts >= e.bandTs) {
      e.band = band;
      e.bandTs = ts;
    }
    const dates = extractIpoDates(title, ts || Date.now());
    for (const k of ["open", "close", "list"]) {
      if (dates[k] && ts >= e.dateTs[k]) {
        e.dates[k] = dates[k];
        e.dateTs[k] = ts;
      }
    }
    if (ts > e.ts) e.ts = ts;
    e.headlines.push({ title, link: it.link, source: it.source, ts });
  }
  return [...byKey.values()];
}

// Lifecycle only moves forward, so the furthest stage any recent headline reports wins;
// explicit open/close dates then refine it (a "closed" IPO can still be headlined as "opens").
function finalizeIpo(e, now) {
  let status = IPO_STAGE_BY_RANK[e.rank] || "";
  const { open, close, list } = e.dates;
  const datesUsable = open && close && close >= open && Math.abs(open - (e.ts || now)) < 45 * 86400000;
  if (status !== "listed" && datesUsable) {
    const closeEnd = close + 17 * 3600000; // bidding ends ~5pm IST on the close date
    if (now < open) status = "upcoming";
    else if (now <= closeEnd) status = "open";
    else if (list && now >= list + 10 * 3600000) status = "listed";
    else status = "awaiting";
  }
  if (!status) return null;

  const age = now - (e.ts || 0);
  if (status === "listed" && age > 14 * 86400000) return null;
  if (status === "awaiting" && age > 14 * 86400000) return null;
  if (status === "upcoming" && !open && age > 21 * 86400000) return null;

  const sorted = [...e.headlines].sort((a, b) => b.ts - a.ts);
  const hi = e.band ? e.band.hi : 0;
  const gmpValue = e.gmp ? e.gmp.value : null;
  const gmpPct = e.gmp ? (e.gmp.pct !== null ? e.gmp.pct : hi && gmpValue !== null ? (gmpValue / hi) * 100 : null) : null;
  return {
    id: `ipo-${e.key}`,
    type: "ipo",
    symbol: "",
    company: e.company,
    source: sorted[0] ? sorted[0].source : "News",
    official: false,
    status,
    gmp: gmpValue,
    gmpPct: gmpPct === null ? null : Math.round(gmpPct * 10) / 10,
    gmpTs: e.gmpTs,
    band: e.band,
    openTs: open,
    closeTs: close,
    listTs: list,
    ts: e.ts,
    hasTime: e.ts > 0,
    headline: `${e.company} IPO`,
    detail: "",
    date: isoOrEmpty(e.ts),
    link: sorted[0] ? sorted[0].link : "",
    headlines: sorted.slice(0, 3)
  };
}



/* ---------- formatting (all in India time) ---------- */

function fmtNumIN(n) {
  return Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function fmtTimeIST(ts) {
  return new Date(ts)
    .toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true })
    .toLowerCase();
}

function fmtDayShortTs(ts) {
  return new Date(ts).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
}

function fmtDayLongTs(ts) {
  return new Date(ts).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
}

function fmtShortTs(ts) {
  return fmtDayShortTs(ts) + ", " + fmtTimeIST(ts);
}

/* "29-Oct-2026" -> "29 Oct 2026" (NSE ex-/record dates carry no time) */
function fmtDateOnly(str) {
  const { ts } = parseStampIst(str);
  return ts ? fmtDayLongTs(ts) : String(str || "");
}

/* A card's time: exact time when the source gave one, otherwise just the date. */
function fmtWhenItem(x) {
  if (x.hasTime === false) {
    const ts = itemTime(x);
    return ts ? fmtDayLongTs(ts) + " \u00b7 date only" : "";
  }
  return fmtWhen(x.date);
}

function dayLabelIST(key, prefix) {
  if (key === "undated") return "Date unknown";
  const pretty = new Date(key + "T12:00:00+05:30").toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", year: "numeric"
  });
  const now = Date.now();
  const p = prefix || "";
  if (key === istDayKey(now)) return p + "Today \u00b7 " + pretty;
  if (key === istDayKey(now - 86400000)) return p + "Yesterday \u00b7 " + pretty;
  if (key === istDayKey(now + 86400000)) return p + "Tomorrow \u00b7 " + pretty;
  return p + pretty;
}

function chipDayLabel(key) {
  if (key === "undated") return "No date";
  const now = Date.now();
  if (key === istDayKey(now)) return "Today";
  if (key === istDayKey(now - 86400000)) return "Yesterday";
  if (key === istDayKey(now + 86400000)) return "Tomorrow";
  return new Date(key + "T12:00:00+05:30").toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short"
  });
}

/* ---------- loading: IPOs and official deals ---------- */

async function loadIpo() {
  const raw = [];
  const seen = new Set();

  await Promise.allSettled(
    IPO_FEEDS.map(async url => {
      try {
        const xml = await nativeFetch(url);
        for (const it of rssItems(xml, "Google News", "news")) {
          if (seen.has(it.id) || isPaywalledPublisher(it.company) || isJunkHeadline(it.headline)) continue;
          seen.add(it.id);
          raw.push({ id: it.id, headline: it.headline, link: it.link, source: it.company, ts: itemTime(it) });
        }
      } catch (e) {
        console.log("IPO feed failed:", e);
      }
    })
  );

  const now = Date.now();
  return aggregateIpo(raw)
    .map(e => finalizeIpo(e, now))
    .filter(Boolean)
    .sort((a, b) => (b.ts || 0) - (a.ts || 0))
    .slice(0, 80);
}

/* Official NSE bulk/block deals. Needs NSE's session, so it can be blocked - the Deals tab says so. */
async function loadDealsOfficial() {
  const raw = JSON.parse(await nativeFetch("https://www.nseindia.com/api/snapshot-capital-market-largedeal"));
  return parseLargeDeals(raw, s => parseStampIst(s).ts);
}

/* News arrives from several feeds with their own idea of "results" or "actions". Re-decide every
   story from its headline: drop paywalled/junk/stale ones and put the rest on the tab it belongs to. */
function curateItems(items) {
  const out = { results: [], actions: [], deals: [], news: [] };

  for (const raw of items) {
    const it = splitPublisher(raw);
    if (isPaywalledPublisher(it.pub) || isJunkHeadline(it.headline)) continue;
    if (staleRoundup(it.headline, itemTime(it))) continue;

    const type = classifyStory(it.headline);
    if (type === "results" && !resultsQuarterOk(it.headline, itemTime(it))) continue; /* an earlier quarter's story */
    const story = { ...it, type };

    if (type === "actions") {
      const k = actionKinds(it.headline);
      story.kinds = k.length ? k : ["other"];
    }

    if (type === "deals") {
      const side = dealSide(it.headline);
      const dk = dealKind(it.headline);
      story.dealType = "news";
      story.side = side;
      story.chips = [
        side ? { k: side.toLowerCase(), t: side } : null,
        { k: "kind", t: dk === "block" ? "BLOCK DEAL" : dk === "bulk" ? "BULK DEAL" : "STAKE" }
      ].filter(Boolean);
    }

    out[type].push(story);
  }

  return out;
}

function kindsOf(x) {
  return x.kinds && x.kinds.length ? x.kinds : ["other"];
}

/* Deals: official NSE rows are block or bulk; reports from the news are "news". Both can be buy or sell. */
function dealKeys(x) {
  const k = new Set([x.official ? x.dealType || "bulk" : "news"]);
  if (x.side) k.add(x.side.toLowerCase());
  return k;
}

function ageLabel(bucket) {
  const d = AGE_DAYS[state.older ? "older" : "fresh"][bucket];
  return d < 2 ? Math.round(d * 24) + " hours" : d + " days";
}

function ageOk(x, bucket) {
  const t = itemTime(x);
  if (!t) return false; /* no date at all: it cannot be called fresh */

  const now = Date.now();
  const days = AGE_DAYS[state.older ? "older" : "fresh"][bucket];
  const ahead = bucket === "actions" ? 45 : 1; /* an announced action can have an ex-date weeks away */

  if (bucket === "actions" && !state.older && x.exDate) {
    const ex = parseStampIst(x.exDate).ts;
    if (ex && ex < now - 2 * 86400000) return false; /* ex-date already passed */
  }

  return t >= now - days * 86400000 && t <= now + ahead * 86400000;
}

function ageFiltered(bucket) {
  return (state.data[bucket] || []).filter(x => ageOk(x, bucket));
}

function ipoAsFeedItem(ipo) {
  const facts = ipoFacts(ipo);
  return {
    id: ipo.id, type: "ipo", symbol: "", company: ipo.company, pub: ipo.source || "News",
    headline: ipo.company + " IPO \u2014 " + (IPO_STATUS_LABEL[ipo.status] || ""),
    detail: facts, link: ipo.link, date: ipo.date
  };
}

/* With a search term, look through every tab, not just the one you are on. */
function allTabItems() {
  const seen = new Set();
  const out = [];
  const pool = [];
  for (const b of ["results", "actions", "deals", "filings", "news", "firms"]) pool.push(...ageFiltered(b));
  pool.push(...(state.data.ipo || []).map(ipoAsFeedItem));
  for (const x of pool) {
    const k = dedupKey(x);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out.sort((a, b) => itemTime(b) - itemTime(a));
}

function filtered() {
  const q = state.q.trim().toLowerCase();
  if (!q) return null;
  const toks = q.split(/\s+/).filter(Boolean);

  return allTabItems().filter(x => {
    const hay = (x.symbol + " " + x.company + " " + (x.pub || "") + " " + x.headline + " " + (x.detail || "")).toLowerCase();
    return toks.every(t => hay.includes(t));
  });
}

/* What the current tab shows: items, plus the counts for the type tabs and the date strip. */
function viewData() {
  const searched = filtered();
  if (searched) return { items: searched, searching: true };

  let base = ageFiltered(state.tab);
  const kindCounts = { all: base.length };
  const cfg = SUBTABS[state.tab];

  if (cfg) {
    for (const x of base) for (const k of cfg.keys(x)) kindCounts[k] = (kindCounts[k] || 0) + 1;
    const sel = state.sub[state.tab] || "all";
    if (sel !== "all") base = base.filter(x => cfg.keys(x).has(sel));
  }

  const byDay = new Map();
  for (const x of base) {
    const t = itemTime(x);
    const key = t ? istDayKey(t) : "undated";
    byDay.set(key, (byDay.get(key) || 0) + 1);
  }
  const dates = [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));

  let sel = state.dateSel[state.tab] || "all";
  if (sel !== "all" && !byDay.has(sel)) sel = "all";

  const items = base
    .filter(x => sel === "all" || (itemTime(x) ? istDayKey(itemTime(x)) : "undated") === sel)
    .sort((a, b) => itemTime(b) - itemTime(a));

  return { items, searching: false, dates, selectedDate: sel, kindCounts, total: base.length, cfg };
}

function renderFilterRows(info) {
  const sub = $("subtabs");
  const bar = $("datebar");
  const show = info && !info.searching;

  sub.hidden = !(show && info.cfg);
  bar.hidden = !show;
  if (!show) return;

  if (!sub.hidden) {
    const sel = state.sub[state.tab] || "all";
    sub.innerHTML = Object.keys(info.cfg.labels)
      .filter(k => k === "all" || info.kindCounts[k])
      .map(k => `<button class="pill${sel === k ? " on" : ""}" data-kind="${k}">${esc(info.cfg.labels[k])} ${info.kindCounts[k] || 0}</button>`)
      .join("");
  }

  if (!bar.hidden) {
    bar.innerHTML =
      `<button class="pill age" data-older="1">\u23f1 Last ${esc(ageLabel(state.tab))} \u00b7 ${state.older ? "latest only" : "show older"}</button>` +
      `<button class="pill${info.selectedDate === "all" ? " on" : ""}" data-date="all">All dates ${info.total}</button>` +
      info.dates
        .map(([k, n]) => `<button class="pill${info.selectedDate === k ? " on" : ""}" data-date="${esc(k)}">${esc(chipDayLabel(k))} ${n}</button>`)
        .join("");
  }
}

/* ---------- cards: headline first, in bold ---------- */

function cardHtml(x) {
  const starred = x.symbol && state.watch.includes(x.symbol);
  const hasDetail = !!(x.detail || "").trim();
  const hasLink = !!(x.link || "");
  const src = x.pub || x.company || "";

  const chips = [];
  if (x.exDate && x.exDate !== "-") chips.push(`<span class="xchip ex">EX-DATE ${esc(fmtDateOnly(x.exDate))}</span>`);
  if (x.recDate && x.recDate !== "-") chips.push(`<span class="xchip">RECORD ${esc(fmtDateOnly(x.recDate))}</span>`);
  for (const c of x.chips || []) chips.push(`<span class="xchip ${esc(c.k)}">${esc(c.t)}</span>`);

  return `
  <article class="card${state.open.has(x.id) ? " open" : ""}" data-card="${esc(x.id)}">
    <div class="cardtop">
      <div class="headline">${esc(x.headline || "")}</div>
      ${x.symbol
        ? `<button class="star${starred ? " on" : ""}" data-star="${esc(x.symbol)}">${starred ? "\u2605" : "\u2606"}</button>`
        : ""}
    </div>

    <div class="sub">
      ${x.symbol
        ? `<b class="symbol">${esc(x.symbol)}</b><span class="price" data-symbol="${esc(x.symbol)}"></span>`
        : ""}
      <span class="src">${esc(x.symbol ? [x.company, src].filter(Boolean).join(" \u00b7 ") : src)}</span>
    </div>

    ${chips.length ? `<div class="chips">${chips.join("")}</div>` : ""}

    ${hasDetail ? `<div class="detail">${esc(x.detail)}</div>` : ""}

    ${alsoLine(x)}

    <div class="meta">
      <span>${esc(fmtWhenItem(x))}</span>
      ${hasDetail
        ? `<button class="act" data-toggle="${esc(x.id)}">${state.open.has(x.id) ? "LESS" : "MORE"}</button>`
        : ""}
      ${hasLink
        ? `<button class="act open-link" data-link="${esc(x.link)}">OPEN \u2197</button>`
        : ""}
    </div>
  </article>`;
}

function dayHeadHtml(key, prefix) {
  return `<div class="dayhead">${esc(dayLabelIST(key, prefix))}</div>`;
}

function ipoFacts(ipo) {
  const band = ipo.band
    ? (ipo.band.lo === ipo.band.hi ? "\u20b9" + fmtNumIN(ipo.band.lo) : "\u20b9" + fmtNumIN(ipo.band.lo) + "\u2013" + fmtNumIN(ipo.band.hi))
    : "";
  return [
    band && "Price band " + band,
    ipo.openTs && "Opens " + fmtDayShortTs(ipo.openTs),
    ipo.closeTs && "Closes " + fmtDayShortTs(ipo.closeTs),
    ipo.listTs && "Lists " + fmtDayShortTs(ipo.listTs)
  ].filter(Boolean).join(" \u00b7 ");
}

function ipoSortInfo(ipo) {
  switch (ipo.status) {
    case "upcoming":
      return ipo.openTs ? { ts: ipo.openTs, kind: "open" } : { ts: ipo.ts, kind: "update" };
    case "open":
      return ipo.closeTs ? { ts: ipo.closeTs, kind: "close" } : { ts: ipo.ts, kind: "update" };
    case "awaiting":
      return ipo.listTs ? { ts: ipo.listTs, kind: "list" } : ipo.closeTs ? { ts: ipo.closeTs, kind: "close" } : { ts: ipo.ts, kind: "update" };
    default:
      return ipo.listTs ? { ts: ipo.listTs, kind: "listed" } : { ts: ipo.ts, kind: "update" };
  }
}

function ipoCardHtml(ipo) {
  const latest = (ipo.headlines || [])[0];
  const url = (latest && latest.link) || ipo.link || "";
  const facts = ipoFacts(ipo) || "Dates not in the headlines yet";

  let gmpHtml;
  const hasValue = ipo.gmp !== null && ipo.gmp !== undefined;
  const hasPct = ipo.gmpPct !== null && ipo.gmpPct !== undefined;
  if (!hasValue && !hasPct) {
    gmpHtml = `<span class="ipo-gmp none">GMP: not reported</span>`;
  } else {
    const signal = hasValue ? ipo.gmp : ipo.gmpPct;
    const dir = signal > 0 ? "up" : signal < 0 ? "down" : "flat";
    const v = hasValue ? (ipo.gmp >= 0 ? "+" : "\u2212") + "\u20b9" + fmtNumIN(Math.abs(ipo.gmp)) : "";
    const p = hasPct ? (ipo.gmpPct >= 0 ? "+" : "\u2212") + Math.abs(ipo.gmpPct).toFixed(1) + "%" : "";
    const asOf = ipo.gmpTs ? " \u00b7 as of " + fmtShortTs(ipo.gmpTs) + " IST" : "";
    gmpHtml = `<span class="ipo-gmp ${dir}">GMP ${esc(v)}${p ? " (" + esc(p) + ")" : ""}<i>${esc(asOf)} \u00b7 unofficial</i></span>`;
  }

  return `
  <article class="card ipo" data-card="${esc(ipo.id)}">
    <div class="cardtop">
      <div class="headline">${esc(ipo.company)} IPO</div>
      <span class="ipo-status ${esc(ipo.status)}">${esc(IPO_STATUS_LABEL[ipo.status] || ipo.status)}</span>
    </div>
    <div class="ipo-facts">${esc(facts)}</div>
    <div class="ipo-gmpline">${gmpHtml}</div>
    ${latest ? `<div class="detail" style="max-height:none">${esc(latest.title)}</div>` : ""}
    <div class="meta">
      <span>${latest ? esc(fmtShortTs(latest.ts) + " IST") : ""}</span>
      ${latest && latest.source ? `<span class="src">via ${esc(latest.source)}</span>` : ""}
      ${url ? `<button class="act open-link" data-link="${esc(url)}">OPEN \u2197</button>` : ""}
    </div>
  </article>`;
}

function ipoHtml() {
  const all = state.data.ipo || [];
  const counts = { all: all.length };
  for (const [k] of IPO_SECTIONS) counts[k] = all.filter(i => i.status === k).length;

  let html = `<div class="note">Built from news headlines - it can miss an issue or misread a headline. GMP is an unofficial grey-market figure; no exchange sets or publishes it.</div>`;
  html += `<div class="pillrow inline">` +
    ["all", ...IPO_SECTIONS.map(s => s[0])]
      .map(k => `<button class="pill${state.ipoFilter === k ? " on" : ""}" data-ipo="${k}">${IPO_CHIP_LABEL[k]} ${counts[k] || 0}</button>`)
      .join("") + `</div>`;

  let any = false;
  for (const [status, title] of IPO_SECTIONS.filter(([k]) => state.ipoFilter === "all" || state.ipoFilter === k)) {
    const group = all.filter(i => i.status === status).map(i => ({ ipo: i, info: ipoSortInfo(i) }));
    if (!group.length) continue;
    any = true;
    group.sort((a, b) => (status === "upcoming" ? a.info.ts - b.info.ts : b.info.ts - a.info.ts));

    html += `<div class="section">${esc(title)} \u00b7 ${group.length}</div>`;
    let last = null;
    for (const { ipo, info } of group) {
      const key = info.ts ? istDayKey(info.ts) : "undated";
      if (key !== last) {
        html += dayHeadHtml(key, IPO_KIND_PREFIX[info.kind]);
        last = key;
      }
      html += ipoCardHtml(ipo);
    }
  }

  if (!any) html += `<div class="note">No IPOs found in the latest headlines for this filter. Tap refresh to try again.</div>`;
  return html;
}

/* ===== end of app glue ===== */



function fmt(d) {
  if (!d) return "";

  const x = parseNseDate(d) || new Date(d);

  if (isNaN(x)) return String(d);

  return x.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function ago(ts) {
  if (!ts) return "Not updated";

  const m = Math.max(
    0,
    Math.round((Date.now() - ts) / 60000)
  );

  if (m < 1) return "Updated just now";

  return m === 1 ? "Updated 1 min ago" : `Updated ${m} min ago`;
}

function yahooUrl(symbol, host) {
  return `https://${host || "query1"}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`;
}

async function yahooQuote(symbol) {
  const hit = quoteCache.get(symbol);

  if (hit && hit.value && (Date.now() - hit.at) < (hit.value.ok && !hit.value.stale ? QUOTE_TTL : 8000)) {
    return hit.value;
  }

  if (hit && hit.pending) {
    return hit.pending;
  }

  const job = fetchQuote(symbol).then(q => {
    if (q.ok) {
      lastGoodQuote.set(symbol, q);
      return q;
    }
    const last = lastGoodQuote.get(symbol);
    return last ? { ...last, stale: true } : q;
  });

  quoteCache.set(symbol, { pending: job, at: 0 });

  const value = await job;

  quoteCache.set(symbol, { value, at: Date.now() });

  return value;
}

async function fetchQuote(symbol) {
  let lastError = "";

  /* Index symbols start with ^ and are used exactly as-is. A company ticker is tried on NSE
     (two Yahoo hosts) and then on BSE - some names only trade on BSE. */
  const attempts = symbol.startsWith("^")
    ? [[symbol, "query1"], [symbol, "query2"]]
    : [[symbol + ".NS", "query1"], [symbol + ".NS", "query2"], [symbol + ".BO", "query1"]];

  for (const [s, host] of attempts) {
    try {
      const raw = JSON.parse(await nativeFetch(yahooUrl(s, host)));
      const m = raw?.chart?.result?.[0]?.meta;

      if (m && m.regularMarketPrice != null) {
        const price = Number(m.regularMarketPrice);

        /* previousClose is the ACTUAL prior session close; chartPreviousClose is the close before
           the whole 5-day window. Fall back to the chart's own closes if neither is given. */
        let prev = null;

        if (m.previousClose != null) {
          prev = Number(m.previousClose);
        } else if (m.chartPreviousClose != null) {
          prev = Number(m.chartPreviousClose);
        } else {
          const closes = (
            raw?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || []
          ).filter(v => typeof v === "number");

          if (closes.length >= 2) {
            prev = Number(closes[closes.length - 2]);
          }
        }

        if (prev == null || !isFinite(prev) || prev === 0) {
          prev = price;
        }

        const change = price - prev;

        return {
          ok: true,
          symbol,
          price,
          previous: prev,
          change,
          percent: prev ? (change / prev) * 100 : 0,
          currency: m.currency || "INR",
          exchange: s.endsWith(".BO") ? "BSE" : "NSE",
          asOfTs: m.regularMarketTime ? m.regularMarketTime * 1000 : 0
        };
      }

      lastError = "No price in response";
    } catch (e) {
      lastError = e?.message || String(e);
    }
  }

  return { ok: false, symbol, error: lastError };
}

/* NSE dates */
function nseDate(days) {
  const d = new Date(Date.now() - days * 86400000);

  /* NSE expects DD-MM-YYYY, not YYYY-MM-DD */
  return [
    String(d.getDate()).padStart(2, "0"),
    String(d.getMonth() + 1).padStart(2, "0"),
    d.getFullYear()
  ].join("-");
}