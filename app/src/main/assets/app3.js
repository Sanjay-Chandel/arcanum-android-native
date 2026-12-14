/* Arcanum - part 3 of 4: functions. Loaded by index.html in order: app1.js, app2.js, app3.js, app.js */


/* NSE API URLs */
function nseUrls() {
  /* 30 days across the whole market was 15,000+ filings - that is
     what made loading and switching tabs feel slow. A week of
     filings/actions is still plenty and loads far faster. */
  return {
    results:
      `https://www.nseindia.com/api/corporates-financial-results?index=equities&period=Quarterly&from_date=${nseDate(45)}&to_date=${nseDate(0)}`,

    actions:
      `https://www.nseindia.com/api/corporates-corporateActions?index=equities&from_date=${nseDate(14)}&to_date=${nseDate(0)}`,

    filings:
      `https://www.nseindia.com/api/corporate-announcements?index=equities&from_date=${nseDate(7)}&to_date=${nseDate(0)}`
  };
}

function normNse(key, raw) {
  const list = Array.isArray(raw)
    ? raw
    : (raw?.data || []);

  return list.map((x, i) => {

    if (key === "results") {
      const sym = x.symbol || "";
      const company = x.companyName || sym;

      const scope =
        x.consolidated === "Consolidated"
          ? "Consolidated"
          : "Standalone";

      const headline = [x.relatingTo, scope]
        .filter(Boolean)
        .join(" \u00b7 ") || "Quarterly results";

      const detailBits = [];
      if (x.audited) detailBits.push(x.audited);
      if (x.fromDate && x.toDate) {
        detailBits.push("Period: " + x.fromDate + " to " + x.toDate);
      }
      if (x.financialYear) detailBits.push("FY: " + x.financialYear);

      return {
        id: "r" + i,
        symbol: sym,
        company,
        headline,
        detail: detailBits.join(" \u00b7 "),
        /* The XBRL link is a raw machine-readable data file, not
           something a person can read - send them to the quote
           page instead. */
        link: sym
          ? "https://www.nseindia.com/get-quotes/equity?symbol=" +
            encodeURIComponent(sym)
          : "",
        date: x.broadCastDate || x.filingDate || ""
      };
    }

    if (key === "actions") {
      const sym = x.symbol || "";
      const company = x.comp || sym;

      const bits = [];
      if (x.exDate && x.exDate !== "-") bits.push("Ex-date: " + x.exDate);
      if (x.recDate && x.recDate !== "-") bits.push("Record date: " + x.recDate);
      if (x.faceVal) bits.push("Face value: \u20b9" + x.faceVal);

      return {
        id: "a" + i,
        symbol: sym,
        company,
        headline: x.subject || "Corporate action",
        exDate: x.exDate && x.exDate !== "-" ? x.exDate : "",
        recDate: x.recDate && x.recDate !== "-" ? x.recDate : "",
        kinds: (k => (k.length ? k : ["other"]))(actionKinds(x.subject || "")),
        detail: bits.join(" \u00b7 "),
        link: sym
          ? "https://www.nseindia.com/get-quotes/equity?symbol=" +
            encodeURIComponent(sym)
          : "",
        /* Show when NSE announced it (has a time); the ex-date stays in the
           detail line above. Falls back to the ex-date if there is no
           announcement time. */
        date: x.caBroadcastDate || (x.exDate && x.exDate !== "-" ? x.exDate : "")
      };
    }

    /* filings / announcements */
    const sym = x.symbol || "";
    const company = x.sm_name || sym;

    return {
      id: "f" + i,
      symbol: sym,
      company,
      headline: x.desc || "Corporate announcement",
      detail: x.attchmntText || "",
      link:
        x.attchmntFile ||
        (sym
          ? "https://www.nseindia.com/get-quotes/equity?symbol=" +
            encodeURIComponent(sym)
          : ""),
      date: x.an_dt || ""
    };
  })
    .filter(x => x.headline)
    .filter((() => {
      /* Keep the first occurrence of each symbol+date+headline
         combination, drop exact repeats. Set-based so it stays
         fast even with thousands of rows. */
      const seen = new Set();
      return x => {
        const key = x.symbol + "|" + x.date + "|" + x.headline;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      };
    })());
}

/* Google News RSS */
function gnews(q) {
  return `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-IN&gl=IN&ceid=IN:en`;
}

/* /rss/search ranks by RELEVANCE, not recency - a keyword match from three
   days ago can outrank something from an hour ago. /rss/headlines/section
   is a true chronological feed, most-recent-first, which is what a "latest
   news" tab actually needs. */
function gnewsTopic(topic) {
  return `https://news.google.com/rss/headlines/section/topic/${topic}?hl=en-IN&gl=IN&ceid=IN:en`;
}

function classifyHeadline(titleRaw) {
  const t = (titleRaw || "").toLowerCase();

  /* Deliberately strict - a loose match here is how generic market
     chatter ends up misfiled into Results/Actions instead of News. */
  const resultWords = [
    "q1 results", "q2 results", "q3 results", "q4 results",
    "quarterly results", "earnings beat", "earnings miss",
    "posts record", "reports profit of", "reports loss of"
  ];
  const actionWords = [
    "dividend record date", "dividend ex-date",
    "bonus issue record date", "bonus shares record date",
    "stock split record date", "buyback record date",
    "rights issue record date", "board meeting"
  ];

  if (resultWords.some(w => t.includes(w))) return "results";
  if (actionWords.some(w => t.includes(w))) return "actions";
  return "news";
}

function matchFirms(text) {
  const lower = (text || "").toLowerCase();
  return WATCHED_FIRMS.filter(f => lower.includes(f.toLowerCase()));
}

function decodeEntities(s) {
  return String(s || "")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function rssItems(xml, source, type) {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const out = [];

  [...doc.querySelectorAll("item")].forEach(it => {
    let title = it.querySelector("title")?.textContent?.trim() || "";
    const link = it.querySelector("link")?.textContent?.trim() || "";
    const desc = it.querySelector("description")?.textContent?.trim() || "";
    const date = it.querySelector("pubDate")?.textContent?.trim() || "";

    /* Google News names the real publisher in <source> and appends it to the title. */
    const pubTag = it.querySelector("source")?.textContent?.trim() || "";
    if (pubTag && title.endsWith(" - " + pubTag)) {
      title = title.slice(0, -(pubTag.length + 3)).trim();
    }
    const pub = pubTag || source;

    /* Google's description just repeats the headline - show nothing instead of it twice. */
    let detail = decodeEntities(desc.replace(/<[^>]*>/g, " "));
    if (detail.toLowerCase().startsWith(title.slice(0, 30).toLowerCase())) detail = "";

    if (title && !isBlockedAggregator(link, title)) {
      out.push({
        id: pub + "-" + Math.abs(hashCode(link || title)),
        symbol: "",
        company: pub,
        headline: title,
        detail,
        date,
        link,
        type
      });
    }
  });

  return out;
}

/* Main feed loader.

   Buckets are now MERGED from two independent sources rather than NSE
   alone: if NSE is slow, rate-limited, or just hasn't picked something
   up yet, the news-based feeds usually already have it, so results and
   actions rarely go empty. Everything is de-duplicated and sorted by
   actual date before display (capRecent) - previously nothing was
   sorted at all, which was the real cause of "not showing the latest". */
async function loadFeed() {
  $("status").textContent = "Loading live web data...";

  const urls = nseUrls();
  const nseErrors = [];
  const nse = { results: [], actions: [], filings: [] };
  const rssPool = [];
  const generic = [];
  let dealsOfficial = [];
  let dealsError = null;
  let ipo = [];
  const tasks = [];

  for (const key of Object.keys(urls)) {
    tasks.push((async () => {
      try {
        const raw = JSON.parse(await nativeFetch(urls[key]));
        nse[key] = normNse(key, raw);

        if (!nse[key].length) {
          const shape = Array.isArray(raw)
            ? "array of " + raw.length
            : "keys: " + Object.keys(raw || {}).join(",").slice(0, 60);
          nseErrors.push(key + ": empty (" + shape + ")");
        }
      } catch (e) {
        const msg = e?.message || String(e);
        console.log("NSE " + key + " failed:", msg);
        nseErrors.push(key + ": " + msg);
      }
    })());
  }

  /* Every story is re-filed from its headline afterwards, so the feeds below only need to
     bring in enough coverage - they no longer decide which tab a story lands on. */
  const targeted = [
    gnews("NSE India Q results net profit when:2d"),
    gnews("quarterly results BSE NSE India when:2d"),
    gnews("NSE India dividend bonus buyback record date when:3d"),
    gnews("stock split rights issue NSE India when:3d"),
    gnews("block deal bulk deal stake sale India NSE BSE when:2d"),
    gnews("buys stake picks up stake invests crore India listed company when:2d"),
    gnewsTopic("BUSINESS")
  ];

  for (const url of targeted) {
    tasks.push((async () => {
      try {
        rssPool.push(...rssItems(await nativeFetch(url), "Google News", "news"));
      } catch (e) {
        console.log("News feed failed:", e);
      }
    })());
  }

  for (const feed of GENERIC_FEEDS) {
    tasks.push((async () => {
      try {
        generic.push(...rssItems(await nativeFetch(feed.url), feed.source, "news"));
      } catch (e) {
        console.log("Feed (" + feed.source + ") failed:", e);
      }
    })());
  }

  tasks.push((async () => {
    try {
      dealsOfficial = await loadDealsOfficial();
    } catch (e) {
      dealsError = e?.message || String(e);
    }
  })());

  tasks.push(loadIpo().then(r => { ipo = r; }).catch(e => console.log("IPO failed:", e)));

  await Promise.allSettled(tasks);

  const curated = curateItems([...rssPool, ...generic]);

  /* Brokerage/analyst call tracking - the "Firms" tab. */
  const firms = generic
    .map(splitPublisher)
    .filter(it => !isPaywalledPublisher(it.pub) && !isJunkHeadline(it.headline))
    .map(it => {
      const hit = matchFirms(it.headline + " " + it.detail);
      return hit.length
        ? { ...it, id: "firm-" + it.id, detail: hit.join(", ") }
        : null;
    })
    .filter(Boolean);

  const dedupe = items => {
    const seen = new Set();
    return items.filter(x => {
      const key = dedupKey(x);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  const nseResults = nse.results.filter(x => resultsQuarterOk(x.headline, itemTime(x)));
  state.data.results = capRecent(dedupe([...nseResults, ...curated.results]), "results");
  state.data.actions = capRecent(dedupe([...nse.actions, ...curated.actions]), "actions");
  state.data.deals = capRecent(dedupe(curated.deals), "deals");
  state.data.filings = capRecent(nse.filings, "filings");
  state.data.news = capRecent(dedupe(curated.news), "news");
  state.data.firms = capRecent(dedupe(firms), "firms");

  /* One entry per story: the same result reported by many sites becomes a single card
     with an "Also reported by" line. */
  foldStories(state.data);

  /* Official NSE deal rows go on top of the news reports, biggest first within a day. */
  state.data.deals = capRecent([...dealsOfficial, ...state.data.deals], "deals");
  state.dealsStatus = { official: dealsOfficial.length, error: dealsError };

  state.data.ipo = ipo;
  state.ts = Date.now();

  render();

  $("status").textContent = nseErrors.length
    ? "NSE → " + nseErrors.join(" · ") + " (showing news-source results)"
    : "Live data • NSE + Google News + Yahoo Finance";
}

function paintPrice(node, q) {
  if (!q?.ok) return;

  const cls =
    q.change > 0 ? "up" :
    q.change < 0 ? "down" :
    "flat";

  node.textContent =
    `${q.price.toFixed(2)} ${q.change >= 0 ? "+" : ""}${q.change.toFixed(2)}`;

  node.className = "price " + cls;
}

async function enrichPrices(items) {
  const nodes = [...document.querySelectorAll("[data-symbol]")]
    .filter(n => n.dataset.symbol);

  /* Anything already cached is painted immediately, with no
     network call at all. This is what makes searching feel fast. */
  const need = [];

  nodes.forEach(n => {
    const s = n.dataset.symbol;
    const hit = quoteCache.get(s);

    if (hit && hit.value && (Date.now() - hit.at) < QUOTE_TTL) {
      paintPrice(n, hit.value);
    } else if (!need.includes(s)) {
      need.push(s);
    }
  });

  /* Only fetch what we do not already have, and cap it so a long
     list never fires off dozens of requests at once. */
  const batch = need.slice(0, 12);

  const token = ++enrichPrices.run;

  await Promise.all(
    batch.map(async s => {
      const q = await yahooQuote(s);

      /* A newer render started while this was in flight - drop it. */
      if (token !== enrichPrices.run) return;

      document
        .querySelectorAll(`[data-symbol="${CSS.escape(s)}"]`)
        .forEach(n => paintPrice(n, q));
    })
  );
}

function dealsNoteHtml() {
  const st = state.dealsStatus || {};
  const msg = st.official
    ? "Official NSE bulk/block deals are published after the market closes with a date only (no time of day). Reports from the news carry their own publish time."
    : st.error
      ? "NSE's official bulk/block deal list couldn't be reached right now, so only deal reports from the news are shown (no client-level buy/sell data)."
      : "NSE has not published bulk/block deals for the latest session yet. Reports from the news are shown meanwhile.";
  return `<div class="note">${esc(msg)}</div>`;
}

function render() {
  ["results", "actions", "deals", "filings", "news", "ipo", "firms"].forEach(k => {
    const el = $("n-" + k);
    if (el) el.textContent = k === "ipo" ? (state.data.ipo || []).length : ageFiltered(k).length;
  });

  $("n-watch").textContent = state.watch.length;

  document
    .querySelectorAll("nav button")
    .forEach(b => b.classList.toggle("active", b.dataset.tab === state.tab));

  $("watchPanel").hidden = state.tab !== "watchlist";
  $("list").hidden = state.tab === "watchlist";

  if (state.tab === "watchlist") {
    renderFilterRows(null);
    renderWatch();
    $("updated").textContent = ago(state.ts);
    return;
  }

  const searching = !!state.q.trim();

  if (state.tab === "ipo" && !searching) {
    renderFilterRows(null);
    $("empty").hidden = true;
    $("list").innerHTML = ipoHtml();
    $("updated").textContent = ago(state.ts);
    return;
  }

  const info = viewData();
  renderFilterRows(info);

  const items = info.items;

  $("empty").hidden = items.length > 0;
  $("empty").textContent = items.length
    ? ""
    : searching
      ? "Nothing found for this search in any tab."
      : "No matching items. Try another filter or refresh.";

  /* Rendering thousands of cards in one go is what made the app feel slow - one page at a time. */
  const visible = items.slice(0, state.shown);
  const remaining = items.length - visible.length;

  let html = "";

  if (state.tab === "deals" && !searching) html += dealsNoteHtml();

  if (searching && items.length) {
    html += `<div class="note">Searching <b>all tabs</b> for \u201c${esc(state.q.trim())}\u201d \u00b7 ${items.length} match${items.length === 1 ? "" : "es"}</div>`;
  }

  let lastKey = null;
  for (const x of visible) {
    const t = itemTime(x);
    const key = t ? istDayKey(t) : "undated";
    if (key !== lastKey) {
      html += dayHeadHtml(key);
      lastKey = key;
    }
    html += cardHtml(x);
  }

  if (remaining > 0) {
    html += `<button id="loadMore" class="loadmore">Show ${Math.min(remaining, 60)} more (${remaining} left)</button>`;
  }

  $("list").innerHTML = html;

  enrichPrices(visible);

  $("updated").textContent = ago(state.ts);
}

function toast(msg) {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 4500);
}

function getSeen() {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) || "{}");
  } catch (e) {
    return {};
  }
}

function setSeen(symbol, ids) {
  const all = getSeen();
  all[symbol] = ids.slice(0, 80);
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(all));
  } catch (e) {}
}

/* "tcs", " TCS ", "TCS.NS" and "TCS.BO" are all the same watchlist entry. */
function cleanSymbol(raw) {
  return String(raw || "").trim().toUpperCase().replace(/\s+/g, "").replace(/\.(NS|BO)$/, "");
}

/* ---------- Bridge to the Android side (phone notifications, even when the app is closed) ---------- */

/* Tells Android which stocks are watched, so its background check (about every 15 minutes) can
   alert on new news and filings while the app is closed. */
function syncWatchlistToNative() {
  try {
    if (window.Android?.setWatchlist) Android.setWatchlist(JSON.stringify(state.watch));
  } catch (e) {}
}

/* Android 13+ asks the user before an app may show notifications. */
function askNotificationPermission() {
  try {
    if (window.Android?.requestNotifications) Android.requestNotifications();
  } catch (e) {}
}

function phoneNotify(title, body) {
  try {
    if (window.Android?.notifyNow) Android.notifyNow(title, body);
  } catch (e) {}
}

/* Headlines say "Kalyan Jewellers", not "KALYANKJIL" - look the company name up once so the
   news search matches either spelling. */
async function resolveCompanyName(symbol) {
  if (symbol in state.symNames) return state.symNames[symbol];

  let name = "";
  try {
    const data = JSON.parse(await nativeFetch(
      `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(symbol)}&quotesCount=6&newsCount=0`
    ));
    const quotes = Array.isArray(data?.quotes) ? data.quotes : [];
    const hit =
      quotes.find(q => q.symbol === symbol + ".NS") ||
      quotes.find(q => q.symbol === symbol + ".BO") ||
      quotes.find(q => String(q.symbol || "").startsWith(symbol + "."));
    name = String(hit?.longname || hit?.shortname || "")
      .replace(/\b(limited|ltd\.?|inc\.?|corporation|corp\.?)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
  } catch (e) {
    /* the symbol alone is still searched */
  }

  state.symNames[symbol] = name;
  return name;
}

/* Words of a text, lower-cased and padded with spaces, so a phrase matches as whole words only. */
function normWords(s) {
  return " " + String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() + " ";
}

/* A news headline belongs to a stock only if it names the stock: its symbol as a whole word, the
   company's full name, or the first two words of that name. A story that merely mentions the
   stock in passing (a market roundup, a rival's news) is not shown. */
function isAboutSymbol(headline, symbol, name) {
  const h = normWords(headline);
  const sym = normWords(symbol).trim();

  if ((sym.length >= 3 || /\s/.test(sym)) && h.includes(" " + sym + " ")) return true;

  const words = normWords(name).trim().split(" ").filter(Boolean);

  if (words.length >= 2) {
    if (h.includes(" " + words.join(" ") + " ")) return true;
    if (h.includes(" " + words.slice(0, 2).join(" ") + " ")) return true;
  } else if (words.length === 1 && words[0].length >= 5) {
    if (h.includes(" " + words[0] + " ")) return true;
  }

  return false;
}

/* Latest news and NSE filings for one stock (last 3 days): free sources only, one entry per story. */
async function loadSymbolUpdates(symbol, force) {
  const hit = state.symUpdates[symbol];
  if (!force && hit && Date.now() - hit.at < SYMBOL_TTL) return hit.items;

  let news = [];
  let name = "";
  try {
    name = await resolveCompanyName(symbol);
    const terms = ['"' + symbol + '"'];
    if (name && name.length > 2) terms.push('"' + name + '"');
    const q = "(" + terms.join(" OR ") + ") (share OR stock OR results OR dividend OR order OR IPO) when:3d";
    news = rssItems(await nativeFetch(gnews(q)), "Google News", "news");
  } catch (e) {
    console.log("Updates for " + symbol + " failed:", e);
  }

  const own = [...state.data.filings, ...state.data.results, ...state.data.actions, ...state.data.deals]
    .filter(x => x.symbol === symbol);

  const curated = news
    .map(splitPublisher)
    .filter(it => !isPaywalledPublisher(it.pub) && !isJunkHeadline(it.headline) && !staleRoundup(it.headline, itemTime(it)))
    .filter(it => isAboutSymbol(it.headline, symbol, name))
    .filter(it => itemTime(it) >= Date.now() - 3 * 86400000) /* last 3 days only */
    .map(it => ({ ...it, type: classifyStory(it.headline) }));

  const items = dedupeStories([...own.map(x => splitPublisher({ ...x, type: x.type || "news" })), ...curated])
    .sort((a, b) => itemTime(b) - itemTime(a))
    .slice(0, 6);

  state.symUpdates[symbol] = { at: Date.now(), items };
  return items;
}

/* Adding a stock shows what has been happening with it; what you have already seen is remembered
   so later alerts only mention genuinely new items. */
async function onWatchAdded(symbol) {
  const items = await loadSymbolUpdates(symbol, true);
  setSeen(symbol, items.map(i => i.id));

  toast(
    items.length
      ? `${symbol} added \u2014 ${items.length} recent update${items.length === 1 ? "" : "s"} in the last 3 days`
      : `${symbol} added \u2014 nothing in the last 3 days; you'll be alerted when something new appears`
  );

  phoneNotify(
    items.length
      ? `${symbol} added \u00b7 ${items.length} recent update${items.length === 1 ? "" : "s"}`
      : `${symbol} added to your watchlist`,
    items.length
      ? items.slice(0, 3).map(i => (itemTime(i) ? fmtShortTs(itemTime(i)) + " IST \u00b7 " : "") + i.headline).join("\n")
      : "Nothing in the last 3 days. You'll be notified when something new appears."
  );

  if (state.tab === "watchlist") renderWatch();
}

/* Runs on every refresh while the app is open. (Alerts while the app is CLOSED need Android-side
   code - a web page cannot wake itself up.) */
async function checkWatchAlerts() {
  const seenAll = getSeen();
  const lines = [];

  for (const symbol of state.watch.slice(0, 20)) {
    const items = await loadSymbolUpdates(symbol, true);

    if (!seenAll[symbol]) {
      setSeen(symbol, items.map(i => i.id)); /* first sight: baseline silently */
      continue;
    }

    const seen = new Set(seenAll[symbol]);
    const fresh = items.filter(i => !seen.has(i.id) && itemTime(i) && Date.now() - itemTime(i) < 48 * 3600000);

    if (fresh.length) {
      lines.push(`${symbol}: ${fresh.length} new update${fresh.length === 1 ? "" : "s"}`);
      fresh.forEach(i => state.newIds.add(i.id));
    }

    setSeen(symbol, [...items.map(i => i.id), ...seenAll[symbol]]);
  }

  if (lines.length) toast(lines.slice(0, 3).join(" \u00b7 ") + (lines.length > 3 ? " \u2026" : ""));
  if (state.tab === "watchlist") renderWatch();
}

function toggleWatch(s) {
  if (!s) return;

  const i = state.watch.indexOf(s);
  const adding = i < 0;

  if (adding) {
    state.watch.push(s);
  } else {
    state.watch.splice(i, 1);
  }

  localStorage.setItem(
    "arcanum_watch",
    JSON.stringify(state.watch)
  );

  syncWatchlistToNative();
  if (adding) askNotificationPermission();

  render();

  if (adding) onWatchAdded(s).catch(console.error);
}

function renderWatch() {
  const el = $("watchRows");

  if (!state.watch.length) {
    el.innerHTML =
      `<div id="empty" style="display:block">
        No stocks in watchlist.
      </div>`;
    return;
  }

  el.innerHTML = state.watch.map(s => `
    <div class="wrow">
      <div class="wtop">
        <b class="wsym">${esc(s)}</b>
        <span class="wprice" id="wp-${esc(s)}">Loading...</span>
        <button data-remove="${esc(s)}">\u00d7</button>
      </div>
      <div class="wnews" id="wn-${esc(s)}"><span class="wnone">Checking latest updates...</span></div>
    </div>
  `).join("");

  document
    .querySelectorAll("[data-remove]")
    .forEach(b => {
      b.onclick = () => {
        toggleWatch(b.dataset.remove);
      };
    });

  state.watch.forEach(async s => {
    const q = await yahooQuote(s);
    const e = $("wp-" + s);

    if (!e) return;

    if (!q.ok) {
      e.textContent = "Price unavailable - retrying";
      return;
    }

    const tags = [];
    if (q.stale) tags.push("last known price");
    else if (q.asOfTs) tags.push("as of " + fmtTimeIST(q.asOfTs) + " IST");
    if (q.exchange === "BSE") tags.push("BSE");

    e.className = "wprice " + (q.change > 0 ? "up" : q.change < 0 ? "down" : "flat");
    e.innerHTML =
      `\u20b9${q.price.toFixed(2)} ${q.change >= 0 ? "+" : ""}${q.change.toFixed(2)} ` +
      `(${q.percent >= 0 ? "+" : ""}${(q.percent || 0).toFixed(2)}%)` +
      (tags.length ? ` <i class="wtag">${esc(tags.join(" \u00b7 "))}</i>` : "");
  });

  state.watch.forEach(async s => {
    const items = await loadSymbolUpdates(s, false);
    const box = $("wn-" + s);

    if (!box) return;

    if (!items.length) {
      box.innerHTML = `<span class="wnone">No news or filings in the last 3 days - you'll be alerted when something appears</span>`;
      return;
    }

    box.innerHTML = items.slice(0, 3).map(i => `
      <div class="wnitem${i.link ? " link" : ""}"${i.link ? ` data-link="${esc(i.link)}"` : ""}>
        ${state.newIds.has(i.id) ? `<b class="newtag">NEW</b> ` : ""}<span class="wntime">${esc(fmtWhenItem(i))}</span> ${esc(i.headline)}<i>${esc(i.pub || "")}</i>
      </div>`).join("");
  });
}