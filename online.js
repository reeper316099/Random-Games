/* Online two-player games: a direct browser-to-browser connection (WebRTC).
 *
 * There is no matchmaking server. The host makes an invite code, the friend
 * pastes it and gets a reply code back, and the host pastes that.
 *   Same network: nothing outside the local network is contacted.
 *   Internet:     a public STUN server is asked for each side's public address.
 * Moves travel over an encrypted data channel. Nothing a friend sends is ever
 * put into the page as HTML, and every move is checked by the game's own rules.
 *
 * A game calls RGOnline.init({
 *   game:    id, so a code for one game can't be used in another
 *   sides:   [name of the player who moves first, name of the other]
 *   options: () => the settings both players need (board size, variant)
 *   start:   (options) => start a new two-player game with them
 *   move:    (move) => apply the friend's move; return false if it isn't legal
 *   ply:     () => number of moves played so far
 *   turn:    () => whose turn it is, 0 (moves first) or 1
 *   resign:  (side) => end the game, `side` (0 or 1) having resigned
 *   refresh: () => redraw
 * })
 */
(function () {
  "use strict";
  var STUN = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
  var PREFIX = "RG1.", KEY = "random-games-invite";
  var cfg = null, pc = null, chan = null, connected = false, hosting = false, mine = 0, lan = true, hostSide = 0, ui = {};

  /* ---------- codes ----------
   * The connection details include network addresses. Codes are compressed and
   * scrambled so those can't be read at a glance. This is not encryption:
   * anyone who has a code and knows how can recover them. */
  function scramble(bytes) {
    for (var i = 0; i < bytes.length; i++) bytes[i] ^= KEY.charCodeAt(i % KEY.length) ^ (i * 31 & 255);
    return bytes;
  }
  async function pipe(bytes, Stream) {
    var reader = new Blob([bytes]).stream().pipeThrough(new Stream("deflate-raw")).getReader(), parts = [], size = 0;
    for (;;) {
      var r = await reader.read();
      if (r.done) break;
      size += r.value.length;
      if (size > 60000) throw new Error("code too large");
      parts.push(r.value);
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }
  async function encode(data) {
    var bytes = scramble(await pipe(new TextEncoder().encode(JSON.stringify(data)), CompressionStream));
    return PREFIX + btoa(String.fromCharCode.apply(null, bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  async function decode(code) {
    code = String(code || "").replace(/\s+/g, "");
    if (code.indexOf(PREFIX) !== 0 || code.length > 20000) throw new Error("That isn't an invite code.");
    try {
      var raw = atob(code.slice(PREFIX.length).replace(/-/g, "+").replace(/_/g, "/"));
      var bytes = scramble(Uint8Array.from(raw, function (c) { return c.charCodeAt(0); }));
      return JSON.parse(new TextDecoder().decode(await pipe(bytes, DecompressionStream)));
    } catch (e) { throw new Error("That code is damaged. Copy the whole thing and try again."); }
  }
  function check(data, type) {
    if (!data || data.type !== type || typeof data.sdp !== "string")
      throw new Error(type === "offer" ? "Paste the invite code your friend sent." : "Paste the reply code your friend sent back.");
    if (data.game !== cfg.game) throw new Error("That code is for a different game.");
  }

  /* ---------- connection ---------- */
  function newPeer() {
    close();
    pc = new RTCPeerConnection({ iceServers: lan ? [] : STUN });
    var me = pc;
    me.onconnectionstatechange = function () {
      if (me !== pc) return;
      if (me.connectionState === "failed")
        lost(connected ? "The connection dropped." : "Couldn't connect. " + (lan ? "Check you're both on the same network; some networks stop devices from talking to each other." : "Your network may be blocking direct connections."));
    };
    return me;
  }
  // wait until every address has been found, so one code holds them all
  function gathered(peer) {
    return new Promise(function (done) {
      if (peer.iceGatheringState === "complete") return done();
      var timer = setTimeout(done, 4000);
      peer.addEventListener("icegatheringstatechange", function () {
        if (peer.iceGatheringState === "complete") { clearTimeout(timer); done(); }
      });
    });
  }
  function wire(c) {
    chan = c;
    c.onopen = function () {
      if (c !== chan) return;
      connected = true;
      if (hosting) { mine = hostSide; newGame(); }
      panel(false); badge(); cfg.refresh();
    };
    c.onclose = function () { if (c === chan && connected) lost("Your friend left."); };
    c.onmessage = function (e) { if (c === chan) receive(e.data); };
  }
  async function host() {
    var peer = newPeer(); hosting = true;
    wire(peer.createDataChannel("moves"));
    await peer.setLocalDescription(await peer.createOffer());
    await gathered(peer);
    return encode({ type: "offer", game: cfg.game, lan: lan, sdp: peer.localDescription.sdp });
  }
  async function join(code) {
    var data = await decode(code);
    check(data, "offer");
    lan = !!data.lan;
    var peer = newPeer(); hosting = false;
    peer.ondatachannel = function (e) { wire(e.channel); };
    await peer.setRemoteDescription({ type: "offer", sdp: data.sdp });
    await peer.setLocalDescription(await peer.createAnswer());
    await gathered(peer);
    return encode({ type: "answer", game: cfg.game, sdp: peer.localDescription.sdp });
  }
  async function accept(code) {
    var data = await decode(code);
    check(data, "answer");
    if (!pc || !hosting) throw new Error("Make an invite code first.");
    await pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
  }
  function close() {
    var c = chan, p = pc;
    chan = null; pc = null; connected = false;
    if (c) c.close();
    if (p) p.close();
  }
  function lost(why) {
    close(); badge(); cfg.refresh();
    panel(true); say(why + " The board is still here as a two-player game.");
  }

  /* ---------- messages ---------- */
  function send(msg) { if (connected && chan && chan.readyState === "open") chan.send(JSON.stringify(msg)); }
  function receive(text) {
    var m;
    try { if (String(text).length > 2000) throw 0; m = JSON.parse(text); } catch (e) { return lost("Received something unreadable."); }
    if (!m || typeof m !== "object") return;
    if (m.t === "new" && !hosting) { mine = m.side === 0 ? 1 : 0; cfg.start(m.options || {}); badge(); cfg.refresh(); }
    else if (m.t === "move") {
      if (m.ply !== cfg.ply() || cfg.turn() === mine || !cfg.move(m.move)) lost("The two boards stopped matching.");
    } else if (m.t === "resign") cfg.resign(mine ? 0 : 1);
  }
  function newGame() {
    var options = cfg.options();
    cfg.start(options);
    send({ t: "new", side: mine, options: options });
  }

  /* ---------- screens ---------- */
  var CSS = ".rgo-back{position:fixed;inset:0;z-index:10020;background:rgba(5,8,20,.72);display:none;align-items:center;justify-content:center;padding:14px}" +
    ".rgo-back.on{display:flex}.rgo{width:min(460px,100%);max-height:92vh;overflow:auto;background:#141a2e;color:#eef1fb;border:1px solid rgba(255,255,255,.18);border-radius:16px;padding:18px;font:14px/1.45 system-ui,sans-serif;text-align:left}" +
    ".rgo h2{margin:0 0 6px;font-size:19px}.rgo p{margin:8px 0}.rgo small{color:#aab3cf}.rgo button{font:600 13px system-ui,sans-serif;padding:8px 12px;margin:4px 6px 4px 0;border-radius:10px;border:1px solid rgba(255,255,255,.22);background:#222b48;color:inherit;cursor:pointer}" +
    ".rgo button.on,.rgo button.go{background:#3b63d8;border-color:#7f9cf5}.rgo textarea{box-sizing:border-box;width:100%;height:78px;margin:6px 0;border-radius:10px;border:1px solid rgba(255,255,255,.22);background:#0d1222;color:inherit;padding:8px;font:12px ui-monospace,monospace;word-break:break-all}" +
    ".rgo .warn{border-left:3px solid #ffd36a;padding-left:9px;color:#ffe6ad}.rgo .msg{min-height:1.4em;color:#ffd36a;font-weight:600}" +
    ".rgo-badge{position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:10010;display:none;gap:10px;align-items:center;white-space:nowrap;background:#141a2e;color:#eef1fb;border:1px solid #5eead4;border-radius:999px;padding:6px 8px 6px 14px;font:600 13px system-ui,sans-serif}" +
    ".rgo-badge.on{display:flex}.rgo-badge button{font:600 12px system-ui,sans-serif;border-radius:999px;border:1px solid rgba(255,255,255,.25);background:#222b48;color:inherit;padding:4px 10px;cursor:pointer}";

  function el(tag, props, kids) {
    var n = document.createElement(tag);
    for (var k in props || {}) n[k] = props[k];
    (kids || []).forEach(function (c) { n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }
  function say(text) { if (ui.msg) ui.msg.textContent = text || ""; }
  function panel(show) { if (ui.back) ui.back.classList.toggle("on", show); if (show) draw("home"); }
  function run(promise) { say("Working…"); promise.then(function () {}, function (e) { say(e.message || "Something went wrong."); }); }

  function codeBox(code) {
    var box = el("textarea", { readOnly: true, value: code });
    var copy = el("button", { className: "go", textContent: "Copy code", onclick: function () {
      box.select();
      var ok = function () { say("Copied."); };
      if (navigator.clipboard) navigator.clipboard.writeText(code).then(ok, function () { document.execCommand("copy"); ok(); });
      else { document.execCommand("copy"); ok(); }
    } });
    return [box, copy];
  }
  function draw(step, code) {
    var body = ui.body; body.textContent = ""; say("");
    var add = function () { for (var i = 0; i < arguments.length; i++) body.appendChild(arguments[i]); };
    if (!window.RTCPeerConnection || !window.CompressionStream)
      return add(el("p", { textContent: "This browser can't make a direct connection. Try a current version of Chrome, Edge, Firefox or Safari." }));
    if (connected)
      return add(el("p", { textContent: "You're connected. You play " + cfg.sides[mine] + "." }),
        el("p", {}, [hosting ? el("button", { className: "go", textContent: "New game", onclick: function () { newGame(); panel(false); } }) : el("small", { textContent: "Your friend, as host, starts new games." })]),
        el("button", { textContent: "Disconnect", onclick: function () { close(); badge(); cfg.refresh(); draw("home"); } }));
    if (step === "home") {
      var pick = function (value, label) { return el("button", { className: lan === value ? "on" : "", textContent: label, onclick: function () { lan = value; draw("home"); } }); };
      add(el("p", {}, [pick(true, "Same network (home, school)"), pick(false, "Internet")]),
        el("p", {}, [el("small", { textContent: lan ? "Nothing leaves your network. Some school networks stop devices from reaching each other." : "A public STUN server (Google or Cloudflare) is told your IP address so the two of you can find each other." })]),
        el("p", { className: "warn", textContent: "Only swap codes with people you know. A code lets the other person find your IP address if they know how." }),
        el("p", {}, [el("button", { className: "go", textContent: "Host a game", onclick: function () { draw("host"); } }),
          el("button", { textContent: "Join a game", onclick: function () { draw("join"); } })]));
    } else if (step === "host") {
      var swap = el("input", { type: "checkbox", checked: hostSide === 1, onchange: function () { hostSide = swap.checked ? 1 : 0; } });
      add(el("label", {}, [swap, " Let my friend move first"]),
        el("p", {}, [el("button", { className: "go", textContent: "Make invite code", onclick: function () { run(host().then(function (c) { draw("reply", c); })); } }),
          el("button", { textContent: "Back", onclick: function () { close(); draw("home"); } })]));
    } else if (step === "reply") {
      var reply = el("textarea", { placeholder: "Paste the reply code here" });
      add(el("p", { textContent: "1. Send this invite code to your friend." }));
      add.apply(null, codeBox(code));
      add(el("p", { textContent: "2. Paste the reply code they send back." }), reply,
        el("button", { className: "go", textContent: "Connect", onclick: function () { run(accept(reply.value).then(function () { say("Connecting…"); })); } }),
        el("button", { textContent: "Cancel", onclick: function () { close(); draw("home"); } }));
    } else if (step === "join") {
      var invite = el("textarea", { placeholder: "Paste the invite code here" });
      add(el("p", { textContent: "Paste the invite code your friend sent." }), invite,
        el("button", { className: "go", textContent: "Make reply code", onclick: function () { run(join(invite.value).then(function (c) { draw("answer", c); })); } }),
        el("button", { textContent: "Back", onclick: function () { draw("home"); } }));
    } else {
      add(el("p", { textContent: "Send this reply code back. The game starts when your friend pastes it." }));
      add.apply(null, codeBox(code));
      add(el("button", { textContent: "Cancel", onclick: function () { close(); draw("home"); } }));
    }
  }
  function badge() {
    ui.badge.classList.toggle("on", connected);
    if (connected) ui.label.textContent = "🌐 Online · you are " + cfg.sides[mine];
  }
  function build() {
    document.head.appendChild(el("style", { textContent: CSS }));
    ui.body = el("div"); ui.msg = el("p", { className: "msg" });
    ui.msg.setAttribute("role", "status");
    var box = el("div", { className: "rgo" }, [el("h2", { textContent: "Play a friend online" }), ui.body, ui.msg,
      el("button", { textContent: "Close", onclick: function () { panel(false); } })]);
    box.setAttribute("role", "dialog");
    ui.back = el("div", { className: "rgo-back" }, [box]);
    ui.label = el("span");
    ui.badge = el("div", { className: "rgo-badge" }, [ui.label, el("button", { textContent: "Menu", onclick: function () { panel(true); } })]);
    document.body.appendChild(ui.back); document.body.appendChild(ui.badge);
    var bar = document.querySelector(".topbar .grp") || document.querySelector(".topbar");
    var open = el("button", { type: "button", textContent: "🌐 Online", onclick: function () { panel(true); } });
    open.id = "rgOnlineBtn";
    if (bar) bar.appendChild(open);
  }

  window.RGOnline = {
    init: function (c) { cfg = c; build(); },
    active: function () { return connected; },
    side: function () { return mine; },                      // 0 moves first
    waiting: function (turn) { return connected && turn !== mine; },
    sent: function (move, ply) { send({ t: "move", move: move, ply: ply }); },
    resigned: function () { send({ t: "resign" }); },
    // "New game": the host starts one for both; returns false when not online
    restart: function () {
      if (!connected) return false;
      if (hosting) newGame();
      else { panel(true); say("Ask your friend to start the next game, since they're hosting."); }
      return true;
    },
    // true (with a notice) for things that don't make sense against a live friend
    blocked: function () {
      if (!connected) return false;
      panel(true); say("Disconnect first to do that.");
      return true;
    }
  };
})();
