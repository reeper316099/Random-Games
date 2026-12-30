/* layout.js — shared layout help for the games.
 *
 *  - short windows: compact headers and smaller cards, so the game fits without scrolling
 *  - board games: the board is narrowed until it fits the window height
 *  - phones (and the second settings row on short windows): settings sit behind an "Options" button
 *  - RGHint.show(move, why): the "best move" explanation card used by the Hint buttons
 */
(function () {
  "use strict";
  var page = decodeURIComponent((location.pathname.split("/").pop() || "").replace(/\.html$/, ""));
  var PHONE = "(max-width: 640px)", SHORT = "(min-width: 641px) and (max-height: 960px)";

  // board element per game, and the pixels to keep free underneath it
  var BOARDS = {
    "chess": "#board", "remorse-chess": "#board", "crazyhouse": "#board", "shogi": "#board", "xiangqi": "#board",
    "go": "#board", "gomoku": "#board", "reversi": "#board", "draughts": "#board", "hex": "#board",
    "nine-mens-morris": "#board", "checkers": "#board", "connect-four": "#board", "disguised-king-chess": "#board",
    "backgammon": "#board", "sudoku": "#sgrid", "2048": "#board", "plinko": "#cv", "snake": "#cv"
  };

  var css =
    "@media " + SHORT + "{" +
      "body{padding-top:10px !important}" +
      ".topbar{padding:7px 14px !important;gap:8px !important}" +
      ".title .sub,.topbar .sub,header .sub{display:none !important}" +
      ".title h1,header h1{font-size:20px !important;margin:0 !important}" +
      ".wrap{gap:8px !important}" +
      ".bar{padding-top:6px !important;padding-bottom:6px !important}" +
      ".table .card:not(.sm),.handBox .card:not(.sm),.table ~ * .card:not(.sm){--cw:clamp(40px,7.6vh,70px)}" +
      ".table{margin-top:6px !important;margin-bottom:6px !important;padding-top:10px !important;padding-bottom:10px !important;min-height:0 !important}" +
      ".handBox{padding-top:6px !important;padding-bottom:4px !important}" +
      ".handBox .hand{--cw:clamp(40px,7.6vh,70px);padding-top:14px !important;min-height:0 !important}" +
      ".table .trick{--cw:clamp(40px,7.6vh,70px);min-height:calc(var(--cw) * 1.4 + 22px) !important}" +
    "}" +
    "@media (min-width: 641px) and (max-width: 1320px) and (max-height:960px){" +
      ".topbar{padding-left:104px !important;padding-right:122px !important}" +
    "}" +
    "@media (max-width: 640px){" +
      ".wrap{grid-template-columns:minmax(0,1fr) !important}" +
      ".topbar .grp,.topbar .title,.bar .grp{min-width:0;max-width:100%;flex-wrap:wrap}" +
      ".table .opps{flex-wrap:nowrap !important;gap:5px !important}" +
      ".table .opps > *{flex:1 1 0;min-width:0;zoom:.72}" +
    "}" +
    ".rg-optbtn{display:none}" +
    ".rg-has-opts .rg-optbtn{display:inline-block}" +
    "body:not(.rg-open) .rg-opt{display:none !important}" +
    ".rg-hint{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:60;width:min(520px,calc(100vw - 24px));" +
      "box-sizing:border-box;display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-radius:14px;" +
      "background:#161c2e;color:#eef1fa;border:1px solid rgba(255,211,106,.65);box-shadow:0 14px 40px rgba(0,0,0,.55);" +
      "font:14px/1.45 system-ui,-apple-system,'Segoe UI',sans-serif;text-align:left}" +
    ".rg-hint b{display:block;color:#ffd36a;margin-bottom:2px}" +
    ".rg-hint > div{flex:1}" +
    ".rg-hint button{all:unset;cursor:pointer;padding:0 4px;font-size:18px;line-height:1;color:#b7bdd6}" +
    ".rg-hint button:focus-visible{outline:2px solid #ffd36a}";

  var style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  // ---------- best-move explanation ----------
  var card = null, shownAt = 0;
  function hide() { if (card) { card.remove(); card = null; } }
  function show(move, why) {
    hide();
    card = document.createElement("div");
    card.className = "rg-hint";
    card.setAttribute("role", "status");
    var text = document.createElement("div"), head = document.createElement("b"), body = document.createElement("span"), x = document.createElement("button");
    head.textContent = "💡 " + (move || "Best move");
    body.textContent = why || "";
    x.textContent = "✕";
    x.setAttribute("aria-label", "Close hint");
    x.addEventListener("click", hide);
    text.appendChild(head); text.appendChild(body); card.appendChild(text); card.appendChild(x);
    document.body.appendChild(card);
    shownAt = Date.now();
  }
  // any later action on the page makes the advice stale
  document.addEventListener("pointerdown", function (e) {
    if (card && !card.contains(e.target) && Date.now() - shownAt > 250) hide();
  }, true);
  document.addEventListener("keydown", function (e) { if (card && e.key === "Escape") hide(); });
  // "a, b and c" -> a capitalised sentence
  function sentence(parts) {
    parts = parts.filter(Boolean);
    if (!parts.length) return "";
    var t = parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1] : parts[0];
    return t.charAt(0).toUpperCase() + t.slice(1) + ".";
  }

  /* Explains a move in a chess-like game from what it visibly does.
   *   o.squares            number of board squares
   *   o.piece(board, sq)   { side, value, name, royal } or null
   *   o.attacks(board, sq, side)   does `side` attack that square
   *   o.before, o.after, o.us, o.them, o.from (-1 for a drop), o.to
   *   o.captured, o.check, o.mate, o.extra (more phrases), o.quiet (phrase if nothing else applies)
   */
  function explainMove(o) {
    if (o.mate) return "This is checkmate and wins the game.";
    var after = o.piece(o.after, o.to), mover = o.from >= 0 ? o.piece(o.before, o.from) : after;
    var target = o.piece(o.before, o.to), cap = o.captured || (target && target.side === o.them ? target : null);
    var parts = [], exposed = o.attacks(o.after, o.to, o.them), i, p;
    if (cap) parts.push("captures their " + cap.name + (!exposed ? " for free" : cap.value > mover.value ? ", which is worth more than your " + mover.name : ""));
    if (o.check) parts.push("gives check");
    (o.extra || []).forEach(function (x) { parts.push(x); });
    if (o.from >= 0 && !mover.royal && o.attacks(o.before, o.from, o.them) && !exposed) parts.push("moves your " + mover.name + " out of danger");
    var threats = [], saved = [], guarded = [];
    for (i = 0; i < o.squares; i++) {
      p = o.piece(o.after, i);
      if (!p || p.royal || i === o.to) continue;
      if (p.side === o.them) {
        if (o.attacks(o.after, i, o.us) && !o.attacks(o.before, i, o.us) && (!mover || p.value >= mover.value || !o.attacks(o.after, i, o.them))) threats.push(p);
      } else if (o.attacks(o.before, i, o.them)) {
        if (!o.attacks(o.after, i, o.them)) saved.push(p);
        else if (!o.attacks(o.before, i, o.us) && o.attacks(o.after, i, o.us)) guarded.push(p);
      }
    }
    var most = function (a) { return a.sort(function (x, y) { return y.value - x.value; }); };
    if (threats.length > 1) parts.push("attacks their " + most(threats)[0].name + " and " + threats[1].name + " at once");
    else if (threats.length) parts.push("attacks their " + threats[0].name);
    if (saved.length) parts.push("shields your " + most(saved)[0].name);
    else if (guarded.length) parts.push("defends your " + most(guarded)[0].name);
    var quiet = o.quiet;
    if (!parts.length && !quiet) {
      var room = 0;
      for (i = 0; i < o.squares; i++) room += (o.attacks(o.after, i, o.us) ? 1 : 0) - (o.attacks(o.before, i, o.us) ? 1 : 0);
      quiet = room > 0 ? "gives your pieces more room: you control " + room + " more square" + (room > 1 ? "s" : "") + " afterwards"
                       : "improves your position: looking a few moves ahead, it scores best";
    }
    var text = sentence(parts.length ? parts : [quiet]);
    if (exposed && !(mover && mover.royal)) {
      if (!cap) text += o.attacks(o.after, o.to, o.us) ? " They can capture it there, but you can take back." : " They can capture it there; the search judges that worth it.";
      else if (mover.value > cap.value) text += " They can take back, so you would trade your " + mover.name + " for their " + cap.name + "; the search still prefers it.";
    }
    return text;
  }

  /* Explains a card for a trick-taking game.
   *   only, lead, followed, winsNow, last, partnerWinning, avoid (the aim is not to take it),
   *   penalty (the card itself costs points), points (points already in the trick), high (a top card) */
  function trickCard(o) {
    if (o.only) return "It is the only card you are allowed to play.";
    if (o.lead) {
      if (o.avoid) return o.high ? "Leads a high card while it is still fairly safe to get rid of it." : "Leads a low card, so someone else is likely to take the trick.";
      return o.high ? "Leads a top card that is likely to win the trick." : "Leads low and keeps your stronger cards for later.";
    }
    if (o.partnerWinning && !o.winsNow) return "Your partner is already winning the trick, so this saves your stronger cards.";
    if (o.avoid) {
      if (!o.followed) return o.penalty ? "You can't follow suit, so this dumps a penalty card on whoever takes the trick." : "You can't follow suit, so this gets rid of a risky high card that can't win.";
      if (!o.winsNow) return "Stays under the winning card, so you don't take the trick.";
      return o.last && !o.points ? "You end this trick with no points in it, a safe way to shed a high card." : "You have to beat the table or play high here; this is the least costly choice.";
    }
    if (o.winsNow) return o.last ? "Wins the trick." : "Takes the lead in the trick; you keep it unless someone plays higher.";
    return o.followed ? "You can't or needn't beat the winning card, so this gives up as little as possible." : "You can't follow suit, so this throws away a card you are unlikely to need.";
  }

  window.RGHint = { trickCard: trickCard, show: show, hide: hide, sentence: sentence, explainMove: explainMove };

  // ---------- collapsible settings ----------
  function mark() {
    var phone = window.matchMedia(PHONE).matches, short = window.matchMedia(SHORT).matches;
    [].forEach.call(document.querySelectorAll(".rg-opt"), function (e) { e.classList.remove("rg-opt"); });
    var scope = phone ? ".topbar, .bar" : short ? ".bar" : null;
    var found = 0;
    if (scope) {
      [].forEach.call(document.querySelectorAll(scope), function (host) {
        [].forEach.call(host.querySelectorAll(".seg, select"), function (el) {
          // take the labelled group with it, unless that group also holds action buttons
          var unit = el;
          while (unit.parentElement && unit.parentElement !== host && !unit.parentElement.matches(".topbar, .bar") &&
                 ![].some.call(unit.parentElement.querySelectorAll("button"), function (b) { return !b.closest(".seg"); })) {
            unit = unit.parentElement;
          }
          unit.classList.add("rg-opt"); found++;
        });
        if (host.classList.contains("bar") && host.children.length && [].every.call(host.children, function (c) { return c.classList.contains("rg-opt"); })) {
          host.classList.add("rg-opt");
        }
      });
    }
    var bar = document.querySelector(".topbar");
    if (!bar) return;
    var btn = bar.querySelector(".rg-optbtn");
    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rg-optbtn";
      btn.textContent = "⚙ Options";
      btn.addEventListener("click", function () {
        var open = document.body.classList.toggle("rg-open");
        btn.setAttribute("aria-expanded", String(open));
        fit();
      });
      btn.setAttribute("aria-expanded", "false");
      bar.appendChild(btn);
    }
    document.body.classList.toggle("rg-has-opts", found > 0);
  }

  // ---------- fit the board to the window ----------
  function fit() {
    var sel = BOARDS[page], board = sel && document.querySelector(sel);
    if (!board) return;
    var shell = board.closest(".boardShell, .layout > *") || board;
    shell.style.maxWidth = ""; shell.style.marginLeft = ""; shell.style.marginRight = "";
    if (window.matchMedia(PHONE).matches) return;
    var r = board.getBoundingClientRect();
    if (!r.width || !r.height) return;
    var room = window.innerHeight - (r.top + window.scrollY) - 52;   // room for the player bar or labels below
    if (r.height <= room) return;
    var target = Math.max(360, r.width * Math.max(room, 0) / r.height);
    var width = shell.getBoundingClientRect().width - (r.width - target);
    shell.style.maxWidth = Math.round(width) + "px";
    shell.style.marginLeft = shell.style.marginRight = "auto";
    shell.style.width = "100%";
  }

  var timer = 0;
  function later() { clearTimeout(timer); timer = setTimeout(fit, 60); }
  function start() {
    mark(); fit();
    setTimeout(function () { mark(); fit(); }, 250);   // after themes.js and the game have drawn
    window.addEventListener("resize", function () { mark(); later(); });
    document.addEventListener("click", later);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
