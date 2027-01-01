"use strict";
// Loads a game's own bot code straight from its HTML file, with a do-nothing DOM,
// so the arena tests exactly what ships.
const fs = require("fs"), path = require("path"), vm = require("vm");
const GAMES_DIR = path.join(__dirname, "..", "..", "One File Games");

function stub() {
  const store = {};
  const p = new Proxy(function () {}, {
    get(_, k) {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === Symbol.iterator) return function* () {};
      if (k === "length") return 0;
      if (k === "then") return undefined;
      return k in store ? store[k] : p;
    },
    set(_, k, v) { store[k] = v; return true; },
    apply() { return p; },
    construct() { return p; }
  });
  return p;
}

module.exports = function load(game, names) {
  const html = fs.readFileSync(path.join(GAMES_DIR, game + ".html"), "utf8");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const dom = stub();
  const ctx = {
    console, performance, Math: Object.create(Math),
    document: dom, navigator: dom, location: { href: "", search: "", hash: "" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    matchMedia: () => dom, getComputedStyle: () => dom, addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    Audio: dom, Worker: dom, Image: dom, ResizeObserver: dom, MutationObserver: dom
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  // Hand the wanted functions out from inside the script that defines them.
  const out = "globalThis.__A=globalThis.__A||{};" +
    names.map(n => `try{ if(typeof ${n}!=="undefined") __A["${n}"]=${n}; }catch(e){}`).join("");
  for (let src of scripts) {
    const end = src.lastIndexOf("})();");
    const wrapped = /^\s*(["']use strict["'];?\s*)?\(\s*(\(\)\s*=>|function)/.test(src.replace(/^(\s*\/\/.*\n|\s*\/\*[\s\S]*?\*\/)+/, ""));
    src = wrapped && end >= 0 ? src.slice(0, end) + out + "\n" + src.slice(end) : src + "\n" + out;
    try { vm.runInContext(src, ctx, { filename: game + ".html" }); }
    catch (e) { ctx.__err = e; }
  }
  const api = ctx.__A || {};
  const missing = names.filter(n => !(n in api));
  if (missing.length) throw new Error(game + ": could not load " + missing.join(", ") + (ctx.__err ? " (" + ctx.__err.message + ")" : ""));
  api.ctx = ctx;
  return api;
};
