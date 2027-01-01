#!/usr/bin/env node
"use strict";
/* Plays the computer levels of the board games against each other.
 *
 *   node tools/bot-arena/arena.js [game ...] [--games 20] [--jobs 4] [--out results.json]
 *
 * Each pairing is played in colour-swapped pairs from the same random opening.
 * Slow games play half as many. The score is the stronger level's share of the
 * points (a draw is half): about 50% means the two levels play alike.
 */
const { fork } = require("child_process");
const fs = require("fs");
const { GAMES, SLOW } = require("./games");

function seeded(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

if (process.argv[2] === "--worker") {
  const players = {};
  process.on("message", async job => {
    try {
      players[job.game] = players[job.game] || GAMES[job.game]();
      const levels = job.swap ? [job.weak, job.strong] : [job.strong, job.weak];
      const winner = await players[job.game](levels, seeded(job.seed));
      const strongSide = job.swap ? 1 : 0;
      process.send({ job, points: winner < 0 ? 0.5 : winner === strongSide ? 1 : 0 });
    } catch (e) {
      process.send({ job, error: String((e && e.stack) || e) });
    }
  });
} else {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const i = args.indexOf("--" + name);
    return i < 0 ? fallback : args.splice(i, 2)[1];
  };
  const total = Number(opt("games", 20)), jobsN = Number(opt("jobs", 4)), out = opt("out", null);
  const names = args.length ? args : Object.keys(GAMES);
  const unknown = names.filter(n => !GAMES[n]);
  if (unknown.length) { console.error("Unknown game: " + unknown.join(", ")); process.exit(2); }

  const queue = [], table = {};
  for (const game of names) {
    const n = Math.max(2, SLOW.has(game) ? Math.round(total / 2) : total);
    for (const [strong, weak] of [["medium", "easy"], ["hard", "medium"]]) {
      const key = game + " " + strong + ">" + weak;
      table[key] = { game, strong, weak, planned: n, played: 0, wins: 0, draws: 0, losses: 0, errors: 0 };
      for (let i = 0; i < n; i++) queue.push({ key, game, strong, weak, swap: i % 2 === 1, seed: 1000 + (i >> 1) });
    }
  }
  // Quick games first, so most of the table fills in early.
  queue.sort((a, b) => SLOW.has(a.game) - SLOW.has(b.game));

  let running = 0;
  const finishRow = r => {
    const score = r.played ? Math.round(100 * (r.wins + r.draws / 2) / r.played) : 0;
    console.log(`${r.game.padEnd(18)} ${(r.strong + " vs " + r.weak).padEnd(16)} W${r.wins} D${r.draws} L${r.losses}  ${score}%` + (r.errors ? `  (${r.errors} errors)` : ""));
  };
  const start = () => {
    const w = fork(__filename, ["--worker"]);
    running++;
    let current = null;
    const next = () => {
      current = queue.shift();
      if (current) w.send(current);
      else { w.kill(); running--; if (!running) console.log("done"); }
    };
    // a crash inside a bot kills its worker: record it and carry on with a new one
    w.on("exit", code => {
      if(!code || !current) return;
      const r = table[current.key]; r.errors++; current = null;
      console.log(`ERROR ${r.game} ${r.strong}>${r.weak}: the bot crashed`);
      if(r.played + r.errors === r.planned) finishRow(r);
      running--; start();
    });
    w.on("message", m => {
      const r = table[m.job.key];
      if (m.error) { r.errors++; if (r.errors === 1) console.log("ERROR " + m.job.key + ": " + m.error.split("\n").slice(0, 4).join(" | ")); }
      else { r.played++; if (m.points === 1) r.wins++; else if (m.points === 0) r.losses++; else r.draws++; }
      if (r.played + r.errors === r.planned) finishRow(r);
      if (out) fs.writeFileSync(out, JSON.stringify(Object.values(table), null, 1));
      next();
    });
    next();
  };
  for (let i = 0; i < jobsN; i++) start();
}
