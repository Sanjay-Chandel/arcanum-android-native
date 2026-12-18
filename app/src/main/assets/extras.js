/* Arcanum extras: swipe left/right to change tab, and a "Notify me" switch for the tabs that
   can alert you (Results, Actions, Deals, IPO). Loaded last by index.html. */
(function () {
  "use strict";

  var ALERT_KEY = "arcanum_alerts";
  var ALERT_TABS = { results: "Results", actions: "Actions", deals: "Deals", ipo: "IPO" };
  var tabsEl = document.getElementById("tabs");
  var anchor = document.getElementById("datebar");
  if (!tabsEl || !anchor) return;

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

  var bar = document.createElement("div");
  bar.id = "alertbar";
  bar.hidden = true;
  bar.style.cssText = "display:flex;align-items:center;gap:8px;padding:6px 12px;border-bottom:1px solid #d5dae3;font-size:10.5px;color:#5b6475";
  anchor.parentNode.insertBefore(bar, anchor.nextSibling);

  function currentTab() {
    var b = tabButtons()[activeIndex()];
    return b ? b.getAttribute("data-tab") : "";
  }

  function paintBar() {
    var tab = currentTab();
    var prefs = loadPrefs();

    if (tab === "watchlist") {
      bar.hidden = false;
      bar.innerHTML = '<span>\uD83D\uDD14 You are notified about new news and filings for every stock on this list.</span>';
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
      "<span>" + (on ? "checked about every 15 minutes, even when the app is closed" : "tap to get a phone notification") + "</span>";
  }

  bar.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-alert]");
    if (!b) return;
    var tab = b.getAttribute("data-alert");
    var prefs = loadPrefs();
    prefs[tab] = !prefs[tab];
    savePrefs(prefs);

    if (prefs[tab]) {
      try { if (window.Android && window.Android.requestNotifications) window.Android.requestNotifications(); } catch (err) {}
    }

    var say = typeof window.toast === "function" ? window.toast : function () {};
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
  paintBar();

  /* tell Android the saved choices again each time the app opens (it may have been reinstalled) */
  savePrefs(loadPrefs());

  window.__arcanumExtras = true;
})();