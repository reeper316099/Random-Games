"use strict";
// One adapter per board game. play(levels, rng) runs one game between levels[0]
// (moves first) and levels[1] and returns 0, 1, or -1 for a draw.
// `rng` picks the random opening moves, so the same seed gives both colour
// assignments the same start.
const load = require("./load");

const pick = (list, rng) => list[Math.floor(rng() * list.length)];
const sign = (d, margin) => (d > margin ? 0 : d < -margin ? 1 : -1);

function generic(name) {
  return () => {
    const A = load(name, ["G", "search"]), G = A.G;
    const opts = {};
    for (const o of G.options || []) opts[o.key] = String(o.values[0][0]);
    return async (levels, rng) => {
      let s = G.init(opts);
      const first = G.turn(s);
      for (let ply = 0; ply < 300; ply++) {
        const r = G.result(s);
        if (r) return r.win === 0 ? -1 : r.win === first ? 0 : 1;
        const side = G.turn(s) === first ? 0 : 1;
        const m = ply < 2 ? pick(G.moves(s), rng) : A.search(s, levels[side]);
        s = G.apply(s, m);
      }
      return sign(G.evaluate(s, first), 50);
    };
  };
}

const GAMES = {
  draughts: generic("draughts"),
  hex: generic("hex"),
  "nine-mens-morris": generic("nine-mens-morris"),

  "connect-four": () => {
    const A = load("connect-four", ["newPos", "botMove", "drop"]);
    return async (levels, rng) => {
      const pos = A.newPos();
      for (let ply = 0; ply < 42; ply++) {
        const side = pos.turn - 1;
        const open = [0, 1, 2, 3, 4, 5, 6].filter(c => pos.h[c] < 6);
        const col = ply < 2 ? pick(open, rng) : A.botMove(pos, levels[side]);
        if (A.drop(pos, col).w) return side;
      }
      return -1;
    };
  },

  reversi: () => {
    const A = load("reversi", ["initBoard", "moves", "place", "chooseMove", "count"]);
    return async (levels, rng) => {
      const b = A.initBoard();
      let col = 1, passes = 0, ply = 0;
      while (passes < 2) {
        const mv = A.moves(b, col);
        if (!mv.length) { passes++; col = 3 - col; continue; }
        passes = 0;
        A.place(b, ply < 4 ? pick(mv, rng) : A.chooseMove(b, col, levels[col - 1]), col);
        col = 3 - col; ply++;
      }
      return sign(A.count(b, 1) - A.count(b, 2), 0);
    };
  },

  gomoku: () => {
    const A = load("gomoku", ["chooseMove", "wins"]);
    return async (levels, rng) => {
      const N = 15, g = { N, rule: "free", mvs: [], b: new Int8Array(N * N) };
      for (let ply = 0; ply < N * N; ply++) {
        const side = ply % 2;
        let p;
        if (ply < 3) do { p = (5 + Math.floor(rng() * 5)) * N + 5 + Math.floor(rng() * 5); } while (g.b[p]);
        else p = A.chooseMove(g, levels[side]);
        if (p < 0) return -1;
        g.b[p] = side + 1; g.mvs.push(p);
        if (A.wins(g.b, N, p, side + 1, g.rule)) return side;
      }
      return -1;
    };
  },

  checkers: () => {
    const A = load("checkers", ["startBoard", "legalMoves", "applyMove", "chooseMove", "LEVELS"]);
    return async (levels, rng) => {
      let b = A.startBoard(), side = -1;           // black (negative) moves first
      for (let ply = 0; ply < 200; ply++) {
        const who = ply % 2, ms = A.legalMoves(b, side, true);
        if (!ms.length) return 1 - who;
        const m = ply < 3 ? pick(ms, rng) : A.chooseMove(b, side, Object.assign({}, A.LEVELS[levels[who]], { forced: true }));
        b = A.applyMove(b, m); side = -side;
      }
      let d = 0; for (const v of b) d += Math.sign(v) * (Math.abs(v) === 2 ? 1.5 : v ? 1 : 0);
      return sign(-d, 1.9);                        // first player is the negative side
    };
  },

  "ultimate-ttt": () => {
    const A = load("ultimate-ttt", ["newState", "legalMoves", "play", "chooseMove", "bigOutcome"]);
    return async (levels, rng) => {
      const s = A.newState();
      for (let ply = 0; ply < 81; ply++) {
        const side = s.p - 1, ms = A.legalMoves(s);
        if (!ms.length) break;
        A.play(s, ply < 3 ? pick(ms, rng) : A.chooseMove(s, levels[side]));
        const r = A.bigOutcome(s.m);
        if (r) return r === 3 ? -1 : r - 1;
      }
      return -1;
    };
  },

  mancala: () => {
    const A = load("mancala", ["newBoard", "applyMove", "legal", "botChoose"]);
    const turnRound = p => p.slice(7).concat(p.slice(0, 7));
    return async (levels, rng) => {
      let p = A.newBoard(4), side = 0;
      for (let ply = 0; ply < 300; ply++) {
        let m;
        if (ply < 2) m = pick(A.legal(p, side), rng);
        // The bot only ever plays side 1, so show side 0 a turned-round board.
        else m = side === 1 ? A.botChoose(p, levels[1], true, 1) : A.botChoose(turnRound(p), levels[0], true, 1) - 7;
        const r = A.applyMove(p, m, side, true);
        p = r.p;
        if (r.ended) break;
        side = r.next;
      }
      return sign(p[6] - p[13], 0);
    };
  },

  backgammon: () => {
    const A = load("backgammon", ["initState", "plays", "chooseBotPlay", "pips"]);
    return async (levels, rng) => {
      let s = A.initState();
      const die = () => 1 + Math.floor(rng() * 6);  // seeded, so both colours see the same dice
      for (let turn = 0; turn < 400; turn++) {
        const c = turn % 2, a = die(), b = die();
        const dice = a === b ? [a, a, a, a] : [a, b];
        if (A.plays(s, c, dice).length) {
          const x = A.chooseBotPlay(s, c, dice, levels[c]);
          if (x) s = x.s;
          if (s.off[c] === 15) return c;
        }
      }
      return -1;
    };
  },

  xiangqi: () => {
    const A = load("xiangqi", ["startBoard", "legal", "make", "chooseMove", "keyOf"]);
    return async (levels, rng) => {
      let b = A.startBoard(), us = 0;
      const seen = new Map();
      for (let ply = 0; ply < 200; ply++) {
        const ms = A.legal(b, us);
        if (!ms.length) return 1 - us;
        const m = ply < 4 ? pick(ms, rng) : A.chooseMove(b, us, levels[us], (n, t) => seen.get(A.keyOf(n, t)) || 0);
        b = A.make(b, m); us = 1 - us;
        const k = A.keyOf(b, us); seen.set(k, (seen.get(k) || 0) + 1);
        if (seen.get(k) >= 4) break;
      }
      // unfinished: judge on material (chariot 9, cannon 4.5, horse 4, others 2, soldier 1)
      return sign(material(b, p => ({ side: p >> 3 ? 1 : 0, v: [0, 0, 2, 2, 4, 9, 4.5, 1][p & 7] })), 3);
    };
  },

  crazyhouse: () => {
    const A = load("crazyhouse", ["startState", "legal", "make", "inCheck", "chooseMove", "keyOf", "evalSt"]);
    return async (levels, rng) => {
      let st = A.startState();
      const seen = new Map();
      for (let ply = 0; ply < 200; ply++) {
        const us = st.turn, ms = A.legal(st);
        if (!ms.length) return A.inCheck(st, us) ? 1 - us : -1;
        const m = ply < 4 ? pick(ms, rng) : A.chooseMove(st, levels[us], n => seen.get(A.keyOf(n)) || 0);
        st = A.make(st, m);
        const k = A.keyOf(st); seen.set(k, (seen.get(k) || 0) + 1);
        if (seen.get(k) >= 3) return -1;
      }
      return sign(A.evalSt(st), 250);
    };
  },

  shogi: () => {
    const A = load("shogi", ["newGame", "pushMove", "judge", "legal", "searchBest", "LEVELS", "START_SFEN"]);
    return async (levels, rng) => {
      const gm = A.newGame(A.START_SFEN);
      for (let ply = 0; ply < 220; ply++) {
        const pos = gm.snaps[gm.snaps.length - 1], L = A.LEVELS[levels[pos.turn]];
        const m = ply < 4 ? pick(A.legal(pos), rng) : A.searchBest(pos, L.depth, L.ms, L.noise, L.randomTop).move;
        if (m < 0) return 1 - pos.turn;
        A.pushMove(gm, m);
        const end = A.judge(gm);
        if (end) return end.result === "1-0" ? 0 : end.result === "0-1" ? 1 : -1;
      }
      return -1;
    };
  },

  chess: () => {
    const A = load("chess", ["initPosition", "genLegal", "childNode", "aiSearch", "isInCheck"]);
    return async (levels, rng) => {
      let n = { b: A.initPosition(), color: "w", cs: { wK: true, wQ: true, bK: true, bQ: true }, ep: null };
      const seen = new Map();
      for (let ply = 0; ply < 200; ply++) {
        const side = n.color === "w" ? 0 : 1, ms = A.genLegal(n.b, n.color, n.cs, n.ep);
        if (!ms.length) return A.isInCheck(n.b, n.color) ? 1 - side : -1;
        const m = ply < 4 ? pick(ms, rng) : A.aiSearch(n.b, n.color, n.cs, n.ep, levels[side]);
        n = A.childNode(n, m);
        const k = n.color + n.b.join();
        seen.set(k, (seen.get(k) || 0) + 1);
        if (seen.get(k) >= 3) break;
      }
      const V = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };
      return sign(material([].concat(...n.b), p => ({ side: p[0] === "w" ? 0 : 1, v: V[p[1]] })), 3);
    };
  },

  "remorse-chess": () => {
    const A = load("remorse-chess", ["newState", "legal", "botMove", "applyMove", "outcome"]);
    return async (levels, rng) => {
      const st = A.newState(), die = () => 1 + Math.floor(rng() * 6);
      for (let ply = 0; ply < 240; ply++) {
        const o = A.outcome(st);
        if (o) return o.winner === "w" ? 0 : o.winner === "b" ? 1 : -1;
        const side = st.turn === "w" ? 0 : 1, ms = A.legal(st, st.turn);
        const m = ply < 4 ? pick(ms, rng) : A.botMove(st, levels[side]);
        if (!m) return -1;
        A.applyMove(st, m, die);
      }
      const V = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };
      return sign(material(st.board, p => ({ side: p.c === "w" ? 0 : 1, v: V[p.t] })), 3);
    };
  },

  go: () => {
    const A = load("go", ["newState", "geo", "playMove", "areaOwners", "easyMove", "runMcts", "LEVELS"]);
    A.ctx.setTimeout = setTimeout;                 // the tree search runs in timed slices
    const N = 9, g = A.geo(N), komi = 7.5;
    const apply = (s, p, history) => {
      const b = s.b.slice(), caps = [];
      if (A.playMove(b, g, p, s.turn, s.ko, caps) < 0) return null;
      const key = b.join("");
      if (history.has(key)) return null;
      history.add(key);
      // simple ko is covered by the repeated-position check
      return { b, num: s.num.slice(), ko: -1, cap: s.cap.slice(), turn: 3 - s.turn, passes: 0, last: { p, col: s.turn }, moves: s.moves + 1 };
    };
    const search = (s, col) => new Promise(res => A.runMcts(s, N, col, komi, A.LEVELS.medium.ms[N], 0, () => 0, res));
    return async (levels, rng) => {
      let s = A.newState(N, []);
      const history = new Set();
      for (let ply = 0; ply < 140 && s.passes < 2; ply++) {
        const side = s.turn - 1, level = levels[side];
        let p = -1;
        if (ply < 2) p = (2 + Math.floor(rng() * 5)) * N + 2 + Math.floor(rng() * 5);
        else if (level === "easy") p = A.easyMove(s, N, s.turn);
        else p = (await new Promise(res => A.runMcts(s, N, s.turn, komi, A.LEVELS[level].ms[N], 0, () => 0, res))).move;
        const next = p >= 0 ? apply(s, p, history) : null;
        s = next || Object.assign({}, s, { turn: 3 - s.turn, passes: s.passes + 1, ko: -1 });
      }
      const own = new Uint8Array(N * N);
      return sign(A.areaOwners(s.b, g, own) - komi, 0);
    };
  }
};

function material(cells, read) {
  let d = 0;
  for (const p of cells) if (p) { const x = read(p); d += x.side === 0 ? x.v : -x.v; }
  return d;
}

// Games where one move can take several seconds get fewer matches by default.
const SLOW = new Set(["chess", "shogi", "xiangqi", "crazyhouse", "go"]);
module.exports = { GAMES, SLOW };
