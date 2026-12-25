/* Arcanum extras. Loaded last by index.html.
   1. Swipe left/right to change tab.
   2. "Notify me" switch for Results, Actions, Deals and IPO, with a notification status line and
      a test button, so a missing permission or a missing Android update is visible at once.
   3. Watchlist help: if a stock code is wrong ("Price unavailable") it suggests the right NSE code,
      and a company NAME typed in the box is looked up instead of rejected. */
(function () {
  "use strict";

  var ALERT_KEY = "arcanum_alerts";
  var ALERT_TABS = { results: "Results", actions: "Actions", deals: "Deals", ipo: "IPO" };
  var tabsEl = document.getElementById("tabs");
  var anchor = document.getElementById("datebar");
  if (!tabsEl || !anchor) return;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function say(msg) {
    if (typeof window.toast === "function") window.toast(msg);
  }

  /* ---------------------------------------------------------------- swipe between tabs */

  function tabButtons() {
    return Array.prototype.slice.call(tabsEl.querySelectorAll("button[data-tab]"));
  }

  function activeIndex() {
    var b = tabButtons();
    for (var i = 0; i < b.length; i++) if (b[i].classList.contains("active")) return i;
    return 0;
  }

  function goTab(step) {
    var b = tabButtons();
    var j = activeIndex() + step;
    if (j < 0 || j >= b.length) return;
    b[j].click();
    try { b[j].scrollIntoView({ block: "nearest", inline: "center" }); } catch (e) {}
    window.scrollTo(0, 0);
  }

  var startX = 0, startY = 0, startT = 0, tracking = false;

  document.addEventListener("touchstart", function (e) {
    if (!e.touches || e.touches.length !== 1) { tracking = false; return; }
    var t = e.target;
    /* strips that scroll sideways by themselves, and text boxes, must keep their own swipe */
    if (t && t.closest && t.closest("input, textarea, .pillrow, #tabs, #diag")) { tracking = false; return; }
    tracking = true;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    startT = Date.now();
  }, { passive: true });

  document.addEventListener("touchend", function (e) {
    if (!tracking) return;
    tracking = false;
    var t = e.changedTouches && e.changedTouches[0];
    if (!t) return;
    var dx = t.clientX - startX;
    var dy = t.clientY - startY;
    if (Date.now() - startT > 700) return;                 /* a slow drag is scrolling, not a swipe */
    if (Math.abs(dx) < 70) return;                          /* too short */
    if (Math.abs(dx) < Math.abs(dy) * 1.8) return;          /* mostly vertical = scrolling the list */
    goTab(dx < 0 ? 1 : -1);                                 /* swipe left = next tab, right = previous */
  }, { passive: true });

  /* ---------------------------------------------------------------- "notify me" per tab */

  function loadPrefs() {
    try { return JSON.parse(localStorage.getItem(ALERT_KEY) || "{}"); } catch (e) { return {}; }
  }

  function bridgeReady() {
    return !!(window.Android && typeof window.Android.setAlertPrefs === "function");
  }

  function savePrefs(p) {
    try { localStorage.setItem(ALERT_KEY, JSON.stringify(p)); } catch (e) {}
    try { if (bridgeReady()) window.Android.setAlertPrefs(JSON.stringify(p)); } catch (e) {}
  }

  /* "allowed" / "blocked" / "unknown", or "old" when this app build has no notification support */
  function nativeStatus() {
    try {
      if (!window.Android || typeof window.Android.notificationStatus !== "function") return "old";
      return String(window.Android.notificationStatus());
    } catch (e) {
      return "unknown";
    }
  }

  var bar = document.createElement("div");
  bar.id = "alertbar";
  bar.hidden = true;
  bar.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;padding:6px 12px;border-bottom:1px solid #d5dae3;font-size:10.5px;color:#5b6475";
  anchor.parentNode.insertBefore(bar, anchor.nextSibling);

  function currentTab() {
    var b = tabButtons()[activeIndex()];
    return b ? b.getAttribute("data-tab") : "";
  }

  function statusHtml() {
    var s = nativeStatus();
    if (s === "old") return '<span style="width:100%;color:#c81e1e">\u26A0 This app build cannot send phone notifications yet - install the Android update (the 5 Java files).</span>';
    if (s === "blocked") return '<button class="pill" data-fixnotif="1" style="border-color:#c81e1e;color:#c81e1e">\u2717 Notifications are blocked - tap to open settings</button>';
    if (s === "allowed") return '<span style="width:100%;color:#15803d">\u2713 Phone notifications are allowed</span>';
    return "";
  }

  function paintBar() {
    var tab = currentTab();
    var prefs = loadPrefs();

    if (tab === "watchlist") {
      bar.hidden = false;
      bar.innerHTML =
        '<span>\uD83D\uDD14 You are notified about new news and filings for every stock on this list.</span>' +
        '<button class="pill" data-test="1">Send a test notification</button>' + statusHtml();
      return;
    }

    if (!ALERT_TABS[tab]) {
      bar.hidden = true;
      return;
    }

    var on = !!prefs[tab];
    bar.hidden = false;
    bar.innerHTML =
      '<button class="pill' + (on ? " on" : "") + '" data-alert="' + tab + '">\uD83D\uDD14 ' +
      (on ? "Alerts ON" : "Notify me") + " \u00b7 new " + ALERT_TABS[tab] + "</button>" +
      "<span>" + (on ? "checked about every 15 minutes, even when the app is closed" : "tap to get a phone notification") + "</span>" +
      statusHtml();
  }

  bar.addEventListener("click", function (e) {
    var t = e.target.closest ? e.target : null;
    if (!t) return;

    if (t.closest("[data-fixnotif]")) {
      try { window.Android.openNotificationSettings(); } catch (err) { say("Open phone Settings > Apps > Arcanum > Notifications and switch them on."); }
      return;
    }

    if (t.closest("[data-test]")) {
      if (!window.Android || typeof window.Android.notifyNow !== "function") {
        say("This app build cannot send phone notifications yet - install the Android update.");
        return;
      }
      var s = nativeStatus();
      try { if (window.Android.requestNotifications) window.Android.requestNotifications(); } catch (err) {}
      window.Android.notifyNow("Arcanum test notification", "If you can read this, phone notifications work. New items for your watchlist and your alert tabs will appear like this.");
      say(s === "blocked"
        ? "Notifications are BLOCKED for this app - tap the red button to open settings."
        : "Test sent - if nothing appears, check Settings > Apps > Arcanum > Notifications.");
      return;
    }

    var b = t.closest("[data-alert]");
    if (!b) return;
    var tab = b.getAttribute("data-alert");
    var prefs = loadPrefs();
    prefs[tab] = !prefs[tab];
    savePrefs(prefs);

    if (prefs[tab]) {
      try { if (window.Android && window.Android.requestNotifications) window.Android.requestNotifications(); } catch (err) {}
    }

    if (!bridgeReady()) {
      say("Saved, but this app version cannot send alerts yet - install the latest Android update.");
    } else {
      say(prefs[tab]
        ? "Alerts ON for new " + ALERT_TABS[tab] + " - you will get a notification when something new appears"
        : "Alerts OFF for " + ALERT_TABS[tab]);
    }
    paintBar();
  });

  new MutationObserver(paintBar).observe(tabsEl, { attributes: true, subtree: true, attributeFilter: ["class"] });
  document.addEventListener("visibilitychange", paintBar); /* coming back from the phone's settings */
  paintBar();

  /* tell Android the saved choices again each time the app opens (it may have been reinstalled) */
  savePrefs(loadPrefs());

  /* ---------------------------------------------------------------- how fresh is this tab? */

  var freshBar = document.createElement("div");
  freshBar.id = "freshbar";
  freshBar.hidden = true;
  freshBar.style.cssText = "padding:5px 12px;border-bottom:1px solid #d5dae3;font-size:10px;line-height:1.5;color:#5b6475;background:#fafbfd";
  bar.parentNode.insertBefore(freshBar, bar.nextSibling);

  var FRESH_TABS = { results: 1, actions: 1, deals: 1, filings: 1, news: 1, ipo: 1, firms: 1 };
  var NSE_TABS = { results: 1, actions: 1, deals: 1, filings: 1, ipo: 1 };

  function ageText(ms) {
    var m = Math.max(0, Math.round(ms / 60000));
    if (m < 2) return "just now";
    if (m < 90) return m + " min ago";
    var h = Math.round(m / 60);
    if (h < 48) return h + " h ago";
    return Math.round(h / 24) + " days ago";
  }

  function paintFresh() {
    var tab = currentTab();
    if (!FRESH_TABS[tab] || typeof state === "undefined") { freshBar.hidden = true; return; }

    var newest = 0, src = "", count = 0;
    try {
      var items = tab === "ipo" ? (state.data.ipo || []) : ageFiltered(tab);
      count = items.length;
      items.forEach(function (x) {
        var t = tab === "ipo" ? (x.ts || 0) : itemTime(x);
        if (t > newest) { newest = t; src = x.pub || x.source || x.company || ""; }
      });
    } catch (e) { freshBar.hidden = true; return; }

    var parts = [];
    parts.push(newest
      ? "Newest item: <b>" + esc(ageText(Date.now() - newest)) + "</b>" + (src ? " (" + esc(src) + ")" : "")
      : "Nothing new in this window");
    if (state.ts) parts.push("refreshed " + esc(new Date(state.ts).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase()) + " IST");

    var day = new Date(Date.now() + 19800000).getUTCDay();   /* India day: 0 = Sunday, 6 = Saturday */
    var note = "";
    if (NSE_TABS[tab] && (day === 0 || day === 6)) {
      note = '<br><span style="color:#b45309">Weekend: NSE is closed, so this tab shows the latest trading-day data until Monday.</span>';
    }
    var st = document.getElementById("status");
    if (NSE_TABS[tab] && tab !== "ipo" && st && /^NSE/.test(st.textContent)) {
      note += '<br><span style="color:#b45309">NSE did not respond just now, so this tab is built from news reports only (see the line under the tabs).</span>';
    }
    freshBar.innerHTML = parts.join(" \u00b7 ") + note;
    freshBar.hidden = false;
  }

  var updatedEl = document.getElementById("updated");
  if (updatedEl) new MutationObserver(paintFresh).observe(updatedEl, { childList: true, characterData: true, subtree: true });
  new MutationObserver(paintFresh).observe(tabsEl, { attributes: true, subtree: true, attributeFilter: ["class"] });
  paintFresh();

  /* ---------------------------------------------------------------- watchlist: find the right code */

  var rowsEl = document.getElementById("watchRows");
  var addBtn = document.getElementById("addWatch");
  var addInput = document.getElementById("watchInput");
  var addBox = document.querySelector("#watchPanel .add");

  var suggestEl = document.createElement("div");
  suggestEl.id = "wlsuggest";
  suggestEl.hidden = true;
  suggestEl.style.cssText = "margin:0 0 9px;padding:8px 10px;border:1px solid #d5dae3;border-radius:8px;background:#f3f5f9;font-size:11px;line-height:1.9;color:#111";
  if (addBox && addBox.parentNode) addBox.parentNode.insertBefore(suggestEl, addBox.nextSibling);

  /* Yahoo's search finds Indian listings by company name or by a code that is close to the real one. */
  function yahooSearch(q) {
    if (typeof window.nativeFetch !== "function") return Promise.resolve([]);
    return window.nativeFetch("https://query2.finance.yahoo.com/v1/finance/search?q=" + encodeURIComponent(q) + "&quotesCount=10&newsCount=0")
      .then(function (body) {
        var data = JSON.parse(body);
        var quotes = (data && data.quotes) || [];
        var out = [];
        var seen = {};
        quotes.forEach(function (x) {
          var m = String(x.symbol || "").match(/^(.+)\.(NS|BO)$/);
          if (!m || seen[m[1]]) return;
          seen[m[1]] = 1;
          out.push({ symbol: m[1], name: x.longname || x.shortname || m[1], nse: m[2] === "NS" });
        });
        out.sort(function (a, b) { return (b.nse ? 1 : 0) - (a.nse ? 1 : 0); });
        return out;
      }, function () { return []; })
      .then(function (list) { return list; }, function () { return []; });
  }

  var suggestCache = {};

  /* "MIRZAINTERNATIONAL" is not a code; the first letters ("MIRZA") find Mirza International = MIRZAINT. */
  function suggestFor(symbol) {
    if (suggestCache[symbol]) return suggestCache[symbol];
    var tries = [symbol, symbol.slice(0, 8), symbol.slice(0, 6), symbol.slice(0, 5)].filter(function (q, i, a) {
      return q.length >= 4 && a.indexOf(q) === i;
    });
    var p = tries.reduce(function (chain, q) {
      return chain.then(function (found) {
        if (found.length) return found;
        return yahooSearch(q).then(function (list) {
          return list.filter(function (x) { return x.symbol !== symbol; }).slice(0, 3);
        });
      });
    }, Promise.resolve([]));
    suggestCache[symbol] = p;
    return p;
  }

  function saveWatch() {
    try { localStorage.setItem("arcanum_watch", JSON.stringify(state.watch)); } catch (e) {}
    try { syncWatchlistToNative(); } catch (e) {}
  }

  function replaceSymbol(oldSym, newSym) {
    var i = state.watch.indexOf(oldSym);
    if (i < 0) return;
    if (state.watch.indexOf(newSym) >= 0) state.watch.splice(i, 1);
    else state.watch[i] = newSym;
    saveWatch();
    render();
    try { onWatchAdded(newSym).catch(function () {}); } catch (e) {}
  }

  function addSymbol(sym) {
    if (state.watch.indexOf(sym) >= 0) { say(sym + " is already on your watchlist"); return; }
    state.watch.push(sym);
    saveWatch();
    addInput.value = "";
    suggestEl.hidden = true;
    try { askNotificationPermission(); } catch (e) {}
    render();
    try { onWatchAdded(sym).catch(function () {}); } catch (e) {}
  }

  function checkRows() {
    if (!rowsEl) return;
    Array.prototype.forEach.call(rowsEl.querySelectorAll(".wrow"), function (row) {
      var symEl = row.querySelector(".wsym");
      var priceEl = row.querySelector(".wprice");
      if (!symEl || !priceEl) return;
      if (priceEl.textContent.indexOf("Price unavailable") !== 0) return;
      if (row.querySelector(".wfix") || row.getAttribute("data-fixing")) return;

      var sym = symEl.textContent.trim();
      row.setAttribute("data-fixing", "1");
      suggestFor(sym).then(function (list) {
        if (!row.parentNode || row.querySelector(".wfix")) return;
        var box = document.createElement("div");
        box.className = "wfix";
        box.style.cssText = "width:100%;margin-top:6px;font-size:11px;line-height:1.9;color:#7a1212";
        if (list.length) {
          box.innerHTML = "\u26A0 " + esc(sym) + " is not a listed NSE code. Did you mean: " + list.map(function (l) {
            return '<button class="pill" data-use="' + esc(l.symbol) + '" data-old="' + esc(sym) + '">' + esc(l.symbol) + " \u00b7 " + esc(l.name) + "</button>";
          }).join(" ");
        } else {
          box.textContent = "\u26A0 " + sym + " is not a listed NSE code. Use the exact NSE symbol (for example RELIANCE or TCS), or type the company name and tap ADD.";
        }
        row.appendChild(box);
      });
    });
  }

  if (rowsEl) {
    new MutationObserver(checkRows).observe(rowsEl, { childList: true, subtree: true, characterData: true });
    rowsEl.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-use]");
      if (b) replaceSymbol(b.getAttribute("data-old"), b.getAttribute("data-use"));
    });
  }

  /* A company NAME (it has a space) in the box is looked up instead of being rejected as a bad code. */
  if (addBtn && addInput) {
    addBtn.addEventListener("click", function (e) {
      var v = String(addInput.value || "").trim();
      if (!v || !/\s/.test(v)) return; /* a plain code (RELIANCE, M&M, BAJAJ-AUTO) takes the normal path */
      e.stopImmediatePropagation();
      e.preventDefault();
      suggestEl.hidden = false;
      suggestEl.textContent = "Looking up \u201c" + v + "\u201d ...";
      yahooSearch(v).then(function (list) {
        if (!list.length) {
          suggestEl.textContent = "Nothing found for \u201c" + v + "\u201d. Try the NSE code instead (for example RELIANCE or TCS).";
          return;
        }
        suggestEl.innerHTML = "Tap the right company to add it:<br>" + list.slice(0, 5).map(function (l) {
          return '<button class="pill" data-add="' + esc(l.symbol) + '">' + esc(l.symbol) + " \u00b7 " + esc(l.name) + "</button>";
        }).join(" ");
      });
    }, true);

    suggestEl.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-add]");
      if (b) addSymbol(b.getAttribute("data-add"));
    });
  }

  window.__arcanumExtras = true;
})();