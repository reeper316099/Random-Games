/* scores.js — shared helper for reporting game results.
 *
 * Inside the desktop app a game runs in an iframe; we hand the result to the app shell
 * (postMessage), which saves it to the high-score file. On the web (GitHub Pages) there is no
 * shell, so results are kept in localStorage instead and nothing else happens.
 *
 *   RGScores.report("minesweeper", "Easy", "Best time", 42.5, { unit: "s", better: "low", detail: "9x9, 10 mines" });
 *
 * Optional `info` gives the extra detail shown when a score is clicked in High Scores: a list of
 * [label, value] pairs. A pair with no value (just ["Rules"]) is shown as a section heading.
 *   info: [["Bet", "25 chips"], ["Dice", "4 + 3"], ["Rules"], ["Forced jumps", "On"]]
 */
(function () {
  "use strict";
  function cleanInfo(info) {
    if (!Array.isArray(info)) return [];
    var out = [];
    info.forEach(function (row) {
      var label = Array.isArray(row) ? row[0] : row && row.label, value = Array.isArray(row) ? row[1] : row && row.value;
      if (label === undefined || label === null || String(label).trim() === "") return;
      out.push({ label: String(label).slice(0, 200), value: value === undefined || value === null ? "" : String(value).slice(0, 200) });
    });
    return out.slice(0, 60);
  }
  function report(game, category, metric, value, opts) {
    opts = opts || {};
    var entry = {
      game: String(game), category: String(category || ""), metric: String(metric),
      value: Number(value), unit: opts.unit || "", better: opts.better === "low" ? "low" : "high",
      detail: opts.detail || ""
    };
    var info = cleanInfo(opts.info);
    if (info.length) entry.info = info;
    if (!isFinite(entry.value)) return;
    // always keep a local copy (the Scores & Stats page reads it), then tell the desktop app
    try {
      var list = JSON.parse(localStorage.getItem("rg_scores_local") || "[]");
      var copy = JSON.parse(JSON.stringify(entry));
      copy.when = new Date().toISOString();
      list.push(copy);
      localStorage.setItem("rg_scores_local", JSON.stringify(list.slice(-1000)));
    } catch (e) { /* storage unavailable */ }
    try {
      if (window.parent && window.parent !== window) window.parent.postMessage({ type: "rg-score", entry: entry }, "*");
    } catch (e) { /* cross-origin parent */ }
  }
  window.RGScores = { report: report };

  /* RGHost — lets a game call the desktop app's saved-games backend.
   *   RGHost.available().then(ok => ...)   true only inside the desktop app
   *   RGHost.call("SaveGame", "chess", "My game", pgnText).then(...)
   * Outside the app (GitHub Pages) available() resolves false and games use localStorage instead. */
  var pending = {}, nextId = 1, hostState = null, pongWaiters = [];
  window.addEventListener("message", function (ev) {
    var d = ev.data;
    if (!d || ev.source !== window.parent) return;
    if (d.type === "rg-pong") { hostState = true; pongWaiters.splice(0).forEach(function (f) { f(true); }); }
    else if (d.type === "rg-rpc-result" && pending[d.id]) {
      var p = pending[d.id]; delete pending[d.id];
      if (d.ok) p.resolve(d.result); else p.reject(new Error(d.error || "request failed"));
    }
  });
  function available() {
    return new Promise(function (resolve) {
      if (hostState !== null) return resolve(hostState);
      if (window.parent === window) { hostState = false; return resolve(false); }
      pongWaiters.push(resolve);
      try { window.parent.postMessage({ type: "rg-ping" }, "*"); } catch (e) { return resolve(false); }
      setTimeout(function () { if (hostState === null) { hostState = false; pongWaiters.splice(0).forEach(function (f) { f(false); }); } }, 600);
    });
  }
  function call(method) {
    var args = Array.prototype.slice.call(arguments, 1);
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      pending[id] = { resolve: resolve, reject: reject };
      try { window.parent.postMessage({ type: "rg-rpc", id: id, method: method, args: args }, "*"); }
      catch (e) { delete pending[id]; return reject(e); }
      setTimeout(function () { if (pending[id]) { delete pending[id]; reject(new Error("timed out")); } }, 8000);
    });
  }
  window.RGHost = { available: available, call: call };
})();

/* RGDialog.confirm(message) -> Promise<boolean>
 * An in-page replacement for window.confirm(), which desktop webviews often block inside iframes
 * (it silently returns false, so buttons that ask "are you sure?" appear to do nothing). */
(function () {
  "use strict";
  function confirmDialog(message) {
    return new Promise(function (resolve) {
      var prevFocus = document.activeElement;
      var wrap = document.createElement("div");
      wrap.setAttribute("role", "dialog");
      wrap.setAttribute("aria-modal", "true");
      wrap.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.6);padding:16px;font-family:system-ui,-apple-system,Segoe UI,sans-serif";
      var box = document.createElement("div");
      box.style.cssText = "max-width:380px;width:100%;background:#161d2b;color:#e8ecf4;border:1px solid #2c3750;border-radius:12px;padding:18px;box-shadow:0 12px 40px rgba(0,0,0,.5)";
      var p = document.createElement("p");
      p.textContent = message;
      p.style.cssText = "margin:0 0 16px;line-height:1.45;font-size:15px";
      var row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px;justify-content:flex-end";
      function mk(label, primary) {
        var b = document.createElement("button");
        b.type = "button"; b.textContent = label;
        b.style.cssText = "cursor:pointer;font:inherit;font-weight:600;padding:8px 16px;border-radius:8px;border:1px solid " +
          (primary ? "#4f8cff;background:#4f8cff;color:#fff" : "#2c3750;background:#222b3d;color:#e8ecf4");
        return b;
      }
      var no = mk("Cancel", false), yes = mk("Continue", true);
      row.appendChild(no); row.appendChild(yes); box.appendChild(p); box.appendChild(row); wrap.appendChild(box);
      function done(v) {
        document.removeEventListener("keydown", onKey, true);
        wrap.remove();
        try { if (prevFocus && prevFocus.focus) prevFocus.focus(); } catch (e) {}
        resolve(v);
      }
      function onKey(e) {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(false); }
        else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); done(document.activeElement === no ? false : true); }
        else if (e.key === "Tab") { e.preventDefault(); (document.activeElement === yes ? no : yes).focus(); }
        else e.stopPropagation();
      }
      no.addEventListener("click", function () { done(false); });
      yes.addEventListener("click", function () { done(true); });
      wrap.addEventListener("click", function (e) { if (e.target === wrap) done(false); });
      document.addEventListener("keydown", onKey, true);
      document.body.appendChild(wrap);
      yes.focus();
    });
  }
  window.RGDialog = { confirm: confirmDialog };
})();

/* RGStats — per-game play statistics kept in this browser (read by "One File Games/stats.html").
 * Plays and time played are recorded automatically for any game page that loads this file.
 * A game calls RGStats.result("win" | "loss" | "draw") when a game or match against someone ends. */
(function () {
  "use strict";
  var KEY = "rg_stats";
  var m = /([^\/]+)\.html$/.exec(location.pathname);
  var game = m ? decodeURIComponent(m[1]) : "";
  var skip = !game || game === "index" || game === "stats" || game === "daily";
  function load() { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { return {}; } }
  function save(all) { try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { /* storage unavailable */ } }
  function update(fn) {
    if (skip) return;
    var all = load(), g = all[game] || { plays: 0, secs: 0, w: 0, l: 0, d: 0, streak: 0, best: 0, last: "" };
    fn(g); all[game] = g; save(all);
  }
  function result(outcome) {
    update(function (g) {
      if (outcome === "win") { g.w++; g.streak = g.streak > 0 ? g.streak + 1 : 1; if (g.streak > g.best) g.best = g.streak; }
      else if (outcome === "loss") { g.l++; g.streak = g.streak < 0 ? g.streak - 1 : -1; }
      else if (outcome === "draw") { g.d++; g.streak = 0; }
    });
  }
  update(function (g) { g.plays++; g.last = new Date().toISOString(); });
  var since = document.visibilityState === "hidden" ? 0 : Date.now();
  function flush() {
    if (!since) return;
    var s = Math.round((Date.now() - since) / 1000); since = 0;
    if (s > 0 && s < 6 * 3600) update(function (g) { g.secs += s; });
  }
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") flush(); else since = Date.now(); });
  window.addEventListener("pagehide", flush);
  window.RGStats = { result: result };
})();

/* RGDaily — daily challenge mode, switched on by "?daily=YYYY-MM-DD" (see "One File Games/daily.html").
 * The game's random numbers are seeded from the date, so everyone gets the same puzzle or deal, and its
 * browser storage is namespaced so the daily run never touches normal games, settings or bests.
 * A daily game calls RGDaily.done("summary") when the run ends; that keeps the streak. */
(function () {
  "use strict";
  var q = /[?&]daily=(\d{4}-\d\d-\d\d)/.exec(location.search);
  if (!q) return;
  var date = q[1];
  var m = /([^\/]+)\.html$/.exec(location.pathname), game = m ? m[1] : "";
  // seeded random (mulberry32 over an FNV hash of date + game)
  var h = 2166136261, key = date + "|" + game;
  for (var i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  var a = h >>> 0;
  Math.random = function () {
    a = (a + 0x6D2B79F5) >>> 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  var P = Storage.prototype, get = P.getItem, set = P.setItem, rem = P.removeItem;
  var shared = /^rg_|theme|mute|season/i;
  function k(name) { return shared.test(name) ? name : "daily:" + date + ":" + name; }
  try {
    P.getItem = function (n) { return get.call(this, k(n)); };
    P.setItem = function (n, v) { set.call(this, k(n), v); };
    P.removeItem = function (n) { rem.call(this, k(n)); };
    // forget daily runs older than a week
    var old = [];
    for (var j = 0; j < localStorage.length; j++) {
      var name = localStorage.key(j), d = /^daily:(\d{4}-\d\d-\d\d):/.exec(name);
      if (d && Date.parse(date) - Date.parse(d[1]) > 7 * 864e5) old.push(name);
    }
    old.forEach(function (n) { rem.call(localStorage, n); });
  } catch (e) { /* storage unavailable */ }
  function done(summary) {
    try {
      var all = JSON.parse(localStorage.getItem("rg_daily") || "{}");
      all[date] = all[date] || {};
      if (!all[date][game]) all[date][game] = String(summary || "done");
      localStorage.setItem("rg_daily", JSON.stringify(all));
    } catch (e) { /* storage unavailable */ }
  }
  window.RGDaily = { date: date, done: done };
  document.addEventListener("DOMContentLoaded", function () {
    var b = document.createElement("a");
    b.href = "daily.html";
    b.textContent = "📅 Daily challenge · " + date;
    b.style.cssText = "position:fixed;left:50%;bottom:8px;transform:translateX(-50%);z-index:9998;padding:5px 12px;border-radius:999px;background:#ffd36a;color:#2a1a00;font:700 12px system-ui,sans-serif;text-decoration:none;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,.4)";
    document.body.appendChild(b);
  });
})();
