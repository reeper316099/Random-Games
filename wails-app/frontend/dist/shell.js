// Shell for the desktop app: Games tab (iframe) + High Scores tab.
// Games report results with postMessage (see scores.js); we forward them to the Go backend.
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const api = () => (window.go && window.go.main && window.go.main.App) || null;

  const GAMES = {
    blackjack:   { name: "Blackjack",               icon: "🃏" },
    bs:          { name: "BS (Cheat)",              icon: "🤥" },
    "crazy-eights": { name: "Crazy Eights",         icon: "8️⃣" },
    cribbage:    { name: "Cribbage",                icon: "📌" },
    baccarat:    { name: "Baccarat",                icon: "🎴" },
    mancala:     { name: "Mancala",                icon: "🪨" },
    hearts:      { name: "Hearts",                  icon: "♥️" },
    spades:      { name: "Spades",                  icon: "♠️" },
    "video-poker": { name: "Video Poker",           icon: "🂡" },
    "remorse-chess": { name: "Remorse Chess",       icon: "♞" },
    checkers:    { name: "Checkers",                icon: "🔴" },
    chess:       { name: "Chess",                   icon: "♟️" },
    go:          { name: "Go",                      icon: "⚫" },
    shogi:       { name: "Shogi",                   icon: "☗" },
    reversi: { name: "Reversi", icon: "⚪" },
    gomoku: { name: "Gomoku & Renju", icon: "⚫" },
    xiangqi: { name: "Xiangqi", icon: "帥" },
    crazyhouse: { name: "Crazyhouse", icon: "♞" },
    backgammon: { name: "Backgammon", icon: "🎲" },
    "gin-rummy": { name: "Gin Rummy", icon: "🂡" },
    euchre: { name: "Euchre", icon: "♣" },
    plinko: { name: "Plinko", icon: "🔻" },
    sudoku: { name: "Sudoku", icon: "🔢" },
    "2048": { name: "2048", icon: "🔶" },
    battleship: { name: "Battleship", icon: "🚢" },
    "connect-four": { name: "Connect Four", icon: "🔴" },
    yahtzee: { name: "Yahtzee", icon: "🎲" },
    snake: { name: "Snake", icon: "🐍" },
    tetris: { name: "Tetris", icon: "🧱" },
    pinochle: { name: "Pinochle", icon: "♠" },
    "blackjack-variants": { name: "Blackjack Variants", icon: "🂱" },
    canasta: { name: "Canasta", icon: "🂭" },
    dice:        { name: "High Roller Dice",        icon: "🎲" },
    slots:       { name: "Lucky Reels Slots",       icon: "🎰" },
    minesweeper: { name: "Minesweeper",             icon: "💣" },
    poker:       { name: "Texas Hold'em Poker",     icon: "♠️" },
    roulette:    { name: "Royal Roulette",          icon: "🎡" },
    solitaire:   { name: "Solitaire",               icon: "🂡" },
    "ultimate-ttt": { name: "Ultimate Tic-Tac-Toe",  icon: "⭕" },
    draughts: { name: "Draughts Variants", icon: "⛃" },
    "minesweeper-variants": { name: "Minesweeper Variants", icon: "🧨" },
    hex: { name: "Hex", icon: "⬢" },
    "nine-mens-morris": { name: "Nine Men's Morris", icon: "◎" },
    mahjong: { name: "Mahjong Solitaire", icon: "🀄" },
    wordle: { name: "Word Guess", icon: "🟩" },
    hangman: { name: "Hangman", icon: "🪢" },
    dominoes: { name: "Dominoes", icon: "🁫" },
    bridge: { name: "Bridge-lite", icon: "🌉" },
    rummikub: { name: "Rummikub", icon: "🔢" }
  };
  const gameName = id => (GAMES[id] ? GAMES[id].icon + " " + GAMES[id].name : id);

  // ---------- formatting ----------
  function formatValue(v, unit) {
    if (unit === "s") {
      if (v < 60) return v.toFixed(v % 1 ? 1 : 0) + "s";
      const m = Math.floor(v / 60), s = v - m * 60;
      return m + ":" + (s < 10 ? "0" : "") + (s % 1 ? s.toFixed(1) : s);
    }
    const n = Number.isInteger(v) ? v.toLocaleString() : String(v);
    return unit ? n + " " + unit : n;
  }
  function formatDate(iso) {
    const d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  // ---------- tabs ----------
  function showTab(which) {
    const scores = which === "scores";
    $("viewGames").hidden = scores;
    $("viewScores").hidden = !scores;
    $("tabGames").classList.toggle("active", !scores);
    $("tabScores").classList.toggle("active", scores);
    $("tabGames").setAttribute("aria-selected", String(!scores));
    $("tabScores").setAttribute("aria-selected", String(scores));
    if (scores) loadScores();
  }
  // Back to the launcher: reloads the game iframe on games/index.html.
  function goHome() {
    const f = $("gameFrame");
    try { f.contentWindow.location.replace("games/index.html"); } catch (e) { f.src = "games/index.html"; }
  }
  // Clicking "Games" while already on the Games tab (or the app logo) returns to the launcher; from High Scores it keeps your game.
  $("tabGames").addEventListener("click", () => { const already = $("tabGames").classList.contains("active"); showTab("games"); if (already) goHome(); });
  const brand = document.querySelector(".brand");
  if (brand) { brand.style.cursor = "pointer"; brand.setAttribute("role", "link"); brand.setAttribute("tabindex", "0"); brand.title = "Back to all games";
    brand.addEventListener("click", () => { showTab("games"); goHome(); });
    brand.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showTab("games"); goHome(); } }); }
  $("tabScores").addEventListener("click", () => showTab("scores"));

  // ---------- full screen (desktop app only) ----------
  async function toggleFullscreen() {
    const rt = window.runtime;
    if (!rt || !rt.WindowIsFullscreen) return;
    try { (await rt.WindowIsFullscreen()) ? rt.WindowUnfullscreen() : rt.WindowFullscreen(); } catch (e) {}
  }
  $("fsBtn").addEventListener("click", toggleFullscreen);
  if (!(window.runtime && window.runtime.WindowFullscreen)) $("fsBtn").hidden = true;   // plain browser: nothing to toggle
  document.addEventListener("keydown", e => { if (e.key === "F11") { e.preventDefault(); toggleFullscreen(); } });

  // ---------- scores view ----------
  let boards = [];
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  async function loadScores() {
    const a = api();
    try { boards = a ? (await a.GetScores()) || [] : []; } catch (e) { boards = []; }
    try { $("scoresPath").textContent = a ? "Saved at: " + ((await a.ScoresPath()) || "(memory only)") : ""; } catch (e) {}
    renderFilter();
    renderView();
  }
  function renderFilter() {
    const sel = $("gameFilter"), current = sel.value || "";
    const ids = view === "stats"
      ? Object.keys(readStats()).sort((a, b) => plainName(a).localeCompare(plainName(b)))
      : [...new Set(boards.map(b => b.game))];
    sel.innerHTML = "";
    const all = el("option", "", "All games"); all.value = ""; sel.appendChild(all);
    ids.forEach(id => { const o = el("option", "", gameName(id)); o.value = id; sel.appendChild(o); });
    sel.value = ids.includes(current) ? current : "";
  }
  function renderScores() {
    const body = $("scoresBody"); body.innerHTML = "";
    const filter = $("gameFilter").value;
    const shown = boards.filter(b => !filter || b.game === filter);
    if (!shown.length) {
      body.appendChild(el("div", "empty", "No scores yet — win a game and it will show up here."));
      return;
    }
    const grid = el("div", "cards");
    shown.slice().sort((a, b) => plainName(a.game).localeCompare(plainName(b.game)) || (a.category || "").localeCompare(b.category || "")).forEach(b => {
      const card = el("section", "board"), h = el("h3"), title = el("div");
      title.appendChild(el("div", "", plainName(b.game)));
      title.appendChild(el("small", "", [b.category, b.metric].filter(Boolean).join(" · ")));
      h.appendChild(el("span", "ic", GAMES[b.game] ? GAMES[b.game].icon : "🎮")); h.appendChild(title); card.appendChild(h);
      const ol = el("ol");
      b.entries.forEach((e, i) => {
        // click (or Enter) for the full details of this result
        const li = el("li"), row = el("button", "scoreRow"), mid = el("div", "mid");
        row.setAttribute("aria-label", "Show details for rank " + (i + 1) + ": " + formatValue(e.value, e.unit));
        row.appendChild(el("span", "rank", String(i + 1)));
        mid.appendChild(el("div", "", e.detail || b.metric));
        mid.appendChild(el("div", "", formatDate(e.when)));
        row.appendChild(mid);
        row.appendChild(el("span", "val", formatValue(e.value, e.unit)));
        row.addEventListener("click", () => showDetail(b, e, i + 1));
        li.appendChild(row); ol.appendChild(li);
      });
      card.appendChild(ol);
      grid.appendChild(card);
    });
    body.appendChild(grid);
  }
  $("gameFilter").addEventListener("change", renderView);

  // ---------- statistics (written by RGStats in scores.js; the games share this window's storage) ----------
  let view = "scores", sortKey = "plays", sortDir = -1;
  const plainName = id => (GAMES[id] ? GAMES[id].name : id);
  function readStats() { try { return JSON.parse(localStorage.getItem("rg_stats")) || {}; } catch (e) { return {}; } }
  const duration = s => s < 60 ? s + "s" : s < 3600 ? Math.round(s / 60) + "m" : (s / 3600).toFixed(1) + "h";
  function renderTiles() {
    const all = Object.values(readStats()), sum = k => all.reduce((a, g) => a + (g[k] || 0), 0), finished = sum("w") + sum("l") + sum("d");
    const tiles = $("scoresTiles"); tiles.innerHTML = "";
    [["Games played", all.length], ["Visits", sum("plays")], ["Time played", duration(sum("secs"))], ["Wins – Losses", sum("w") + " – " + sum("l")],
     ["Win rate", finished ? Math.round(100 * sum("w") / finished) + "%" : "—"], ["Best win streak", all.reduce((a, g) => Math.max(a, g.best || 0), 0)]].forEach(([label, value]) => {
      const t = el("div", "tile"); t.appendChild(el("b", "", String(value))); t.appendChild(el("span", "", label)); tiles.appendChild(t);
    });
  }
  function renderView() {
    renderTiles();
    if (view === "stats") renderStats(); else renderScores();
    $("scoresPath").hidden = view === "stats";
  }
  function setView(v) {
    view = v;
    [["subScores", "scores"], ["subStats", "stats"]].forEach(([id, k]) => { $(id).classList.toggle("on", v === k); $(id).setAttribute("aria-selected", String(v === k)); });
    renderFilter();
    renderView();
  }
  $("subScores").addEventListener("click", () => setView("scores"));
  $("subStats").addEventListener("click", () => setView("stats"));
  function renderStats() {
    const body = $("scoresBody"); body.innerHTML = "";
    const filter = $("gameFilter").value;
    const rows = Object.entries(readStats()).filter(([id]) => !filter || id === filter).map(([id, g]) => {
      const n = g.w + g.l + g.d;
      return { id, name: plainName(id), plays: g.plays, secs: g.secs, w: g.w, l: g.l, d: g.d, rate: n ? g.w / n : -1, streak: g.streak, best: g.best };
    });
    if (!rows.length) { body.appendChild(el("div", "empty", "Nothing yet — play a game and come back.")); return; }
    rows.sort((a, b) => (a[sortKey] > b[sortKey] ? 1 : a[sortKey] < b[sortKey] ? -1 : 0) * sortDir);
    const table = el("table"), head = el("tr");
    [["name", "Game"], ["plays", "Visits"], ["secs", "Time"], ["w", "Wins"], ["l", "Losses"], ["d", "Draws"], ["rate", "Win rate"], ["streak", "Streak"], ["best", "Best streak"]].forEach(([k, label]) => {
      const th = el("th"), b = el("button", "", label + (sortKey === k ? (sortDir > 0 ? " ▲" : " ▼") : ""));
      b.addEventListener("click", () => { sortDir = sortKey === k ? -sortDir : (k === "name" ? 1 : -1); sortKey = k; renderStats(); });
      th.appendChild(b); head.appendChild(th);
    });
    table.appendChild(head);
    rows.forEach(r => {
      const tr = el("tr");
      const cell = v => tr.appendChild(el("td", "", String(v)));
      [gameName(r.id), r.plays, duration(r.secs), r.w, r.l, r.d].forEach(cell);
      const td = el("td");
      if (r.rate < 0) td.textContent = "—";
      else {
        const pct = Math.round(r.rate * 100), box = el("span", "rate"), meter = el("span", "meter"), fill = el("i");
        fill.style.width = pct + "%"; meter.appendChild(fill); box.appendChild(meter); box.appendChild(el("span", "", pct + "%")); td.appendChild(box);
      }
      tr.appendChild(td);
      cell(r.streak > 0 ? "W" + r.streak : r.streak < 0 ? "L" + -r.streak : "—"); cell(r.best);
      table.appendChild(tr);
    });
    const wrap = el("div", "statsTable"); wrap.appendChild(table); body.appendChild(wrap);
  }

  // ---------- score detail dialog ----------
  let detailReturn = null;
  function showDetail(b, e, rank) {
    $("detailTitle").textContent = gameName(b.game) + (b.category ? " — " + b.category : "");
    $("detailBig").textContent = b.metric + ": " + formatValue(e.value, e.unit);
    const rows = $("detailRows"); rows.innerHTML = "";
    const add = (k, v) => { const r = el("div", "row"); r.appendChild(el("span", "k", k)); r.appendChild(el("span", "v", v)); rows.appendChild(r); };
    add("Rank", "#" + rank + " of " + b.entries.length);
    if (e.when) { const d = new Date(e.when); if (!isNaN(d)) add("When", d.toLocaleString()); }
    if (e.detail) add("Summary", e.detail);
    (e.info || []).forEach(l => { if (l.value) add(l.label, l.value); else rows.appendChild(el("div", "head", l.label)); });
    if (!e.info || !e.info.length) rows.appendChild(el("div", "head", "No extra details were saved for this result"));
    detailReturn = document.activeElement;
    $("detailBox").hidden = false; $("detailClose").focus();
  }
  function closeDetail() { $("detailBox").hidden = true; if (detailReturn && detailReturn.focus) try { detailReturn.focus(); } catch (e) {} }
  $("detailClose").addEventListener("click", closeDetail);
  $("detailBox").addEventListener("click", ev => { if (ev.target === $("detailBox")) closeDetail(); });
  document.addEventListener("keydown", ev => { if (ev.key === "Escape" && !$("detailBox").hidden) closeDetail(); });
  // Two-step reset (no native confirm dialog, which not every desktop webview supports).
  let resetArmed = null;
  $("resetBtn").addEventListener("click", async () => {
    const btn = $("resetBtn"), game = $("gameFilter").value;
    if (!resetArmed) {
      btn.textContent = "Click again to erase " + (game ? gameName(game) : "ALL");
      resetArmed = setTimeout(() => { resetArmed = null; btn.textContent = "Reset…"; }, 4000);
      return;
    }
    clearTimeout(resetArmed); resetArmed = null; btn.textContent = "Reset…";
    if (view === "stats") {
      const all = readStats(); if (game) delete all[game];
      try { localStorage.setItem("rg_stats", JSON.stringify(game ? all : {})); } catch (e) { toast("Could not reset: " + e); return; }
      setView("stats"); return;
    }
    const a = api();
    if (a) { try { await a.ResetScores(game); } catch (e) { toast("Could not reset: " + e); return; } }
    loadScores();
  });

  // ---------- receive scores from games ----------
  let toastTimer = null;
  function toast(msg) {
    const t = $("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 4000);
  }
  // Methods a game is allowed to call on the Go backend (everything else is refused).
  const ALLOWED = new Set(["SaveGame", "ListSaves", "DeleteSave",
    "NearbyHost", "NearbyBrowse", "NearbyJoin", "NearbyAnswer", "NearbySend", "NearbyPoll", "NearbyStop"]);
  // leaving a game ends its nearby connection
  $("gameFrame").addEventListener("load", () => { const a = api(); if (a && a.NearbyStop) a.NearbyStop(); });
  window.addEventListener("message", async ev => {
    const frame = $("gameFrame");
    if (!frame || ev.source !== frame.contentWindow) return;       // only trust our own game iframe
    const d = ev.data;
    if (!d) return;
    const reply = msg => { try { frame.contentWindow.postMessage(msg, "*"); } catch (e) {} };
    if (d.type === "rg-ping") { if (api()) reply({ type: "rg-pong" }); return; }
    if (d.type === "rg-rpc") {
      const a = api();
      if (!a || !ALLOWED.has(d.method) || !Array.isArray(d.args)) {
        reply({ type: "rg-rpc-result", id: d.id, ok: false, error: "not available" });
        return;
      }
      try { reply({ type: "rg-rpc-result", id: d.id, ok: true, result: await a[d.method](...d.args) }); }
      catch (err) { reply({ type: "rg-rpc-result", id: d.id, ok: false, error: String(err && err.message || err) }); }
      return;
    }
    if (d.type !== "rg-score" || !d.entry) return;
    const a = api();
    if (!a) return;
    try {
      const res = await a.SubmitScore(d.entry);
      if (res && res.rank > 0) {
        const e = d.entry;
        const label = gameName(e.game) + (e.category ? " — " + e.category : "") + " · " + e.metric + ": " + formatValue(e.value, e.unit);
        toast((res.newBest ? "🏆 New #1! " : "🏅 Top 10 (#" + res.rank + ") ") + label);
      }
    } catch (err) { console.error("SubmitScore failed", err); }
  });
})();
