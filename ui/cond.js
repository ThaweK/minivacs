'use strict';
// Condition language for layouts, presets and folder entries.
//
//   pos(EPWW_*_CTR) and not covers(EPWA_TWR) or profile(ACC_EPWW)
//
// Operators: and / && / &,  or / || / |,  not / !,  parentheses. Precedence: not > and > or.
// Functions (several arguments = any of them; * and ? are wildcards, case-insensitive):
//   pos(...)        my logged-in position (callsign)        pos(EPWW_*_CTR, EPWW_FMP)
//   profile(...)    my vacs profile id                      profile(ACC_EPWW)
//   covers(...)     a station I currently own (incl. top-down)  covers(EPWA_TWR)
//   online(...)     a station that is online (anyone)       online(EPKK_TMA_*)
//   posonline(...)  a position that is logged in (anyone)   posonline(EPKK_APP)
//   cid(...)        my VATSIM CID                           cid(1234567)
//   connected       connected to the vacs network
//   true / false
// Empty condition = always true.
window.VacsCond = (() => {
  const FUNCS = {
    pos: (c, a) => a.some((g) => match(g, c.pos)),
    position: (c, a) => a.some((g) => match(g, c.pos)),
    profile: (c, a) => a.some((g) => match(g, c.profile)),
    covers: (c, a) => c.own.some((s) => a.some((g) => match(g, s))),
    own: (c, a) => c.own.some((s) => a.some((g) => match(g, s))),
    online: (c, a) => c.stations.some((s) => a.some((g) => match(g, s))),
    posonline: (c, a) => c.positions.some((p) => a.some((g) => match(g, p))),
    cid: (c, a) => a.some((g) => match(g, c.cid)),
    connected: (c) => !!c.connected,
    true: () => true,
    false: () => false,
  };
  const NO_ARGS = new Set(['connected', 'true', 'false']);
  const OPS = { or: ['or', '||', '|'], and: ['and', '&&', '&'], not: ['not', '!'] };

  const reCache = new Map();
  function match(glob, value) {
    if (!value) return false;
    let re = reCache.get(glob);
    if (!re) {
      const src = String(glob).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
      re = new RegExp('^' + src + '$', 'i');
      reCache.set(glob, re);
    }
    return re.test(value);
  }

  function tokenize(text) {
    const toks = [];
    const re = /\s*(&&|\|\||[()!,&|]|[A-Za-z0-9_*?.:-]+)/y;
    let i = 0;
    while (i < text.length) {
      re.lastIndex = i;
      const m = re.exec(text);
      if (!m) {
        const rest = text.slice(i);
        if (/^\s*$/.test(rest)) break;
        throw new Error(`unexpected "${rest.trim()[0]}"`);
      }
      toks.push(m[1]);
      i = re.lastIndex;
    }
    return toks;
  }

  function compile(src) {
    const text = String(src == null ? '' : src).trim();
    if (!text) return () => true;
    const toks = tokenize(text);
    let p = 0;
    const peek = () => toks[p];
    const is = (t, list) => t != null && list.includes(t.toLowerCase());

    function parseOr() {
      let l = parseAnd();
      while (is(peek(), OPS.or)) {
        p++;
        const a = l;
        const r = parseAnd();
        l = (c) => a(c) || r(c);
      }
      return l;
    }
    function parseAnd() {
      let l = parseNot();
      while (is(peek(), OPS.and)) {
        p++;
        const a = l;
        const r = parseNot();
        l = (c) => a(c) && r(c);
      }
      return l;
    }
    function parseNot() {
      if (is(peek(), OPS.not)) {
        p++;
        const x = parseNot();
        return (c) => !x(c);
      }
      return parsePrimary();
    }
    function parsePrimary() {
      const t = toks[p++];
      if (t == null) throw new Error('condition ends too early');
      if (t === '(') {
        const e = parseOr();
        if (toks[p++] !== ')') throw new Error('missing ")"');
        return e;
      }
      const name = t.toLowerCase();
      const fn = FUNCS[name];
      if (!fn) throw new Error(`unknown "${t}" (use pos, profile, covers, online, posonline, cid, connected)`);
      const args = [];
      if (peek() === '(') {
        p++;
        for (;;) {
          const a = toks[p++];
          if (a == null) throw new Error(`missing ")" after ${name}(`);
          if (a === ')') break;
          if (a === ',') continue;
          if (/^[(!&|]/.test(a)) throw new Error(`bad argument "${a}" in ${name}()`);
          args.push(a.toUpperCase());
        }
      }
      if (!NO_ARGS.has(name) && !args.length) throw new Error(`${name}() needs at least one ID`);
      return (c) => fn(c, args);
    }

    const f = parseOr();
    if (p < toks.length) throw new Error(`unexpected "${toks[p]}"`);
    return f;
  }

  // Cached compile; returns { fn } or { error }.
  const cache = new Map();
  function get(src) {
    const key = String(src == null ? '' : src).trim();
    let r = cache.get(key);
    if (!r) {
      try { r = { fn: compile(key) }; } catch (e) { r = { error: e.message }; }
      cache.set(key, r);
    }
    return r;
  }

  return {
    // Invalid conditions evaluate to false (the settings view refuses to save them).
    test(src, ctx) { const r = get(src); return r.fn ? r.fn(ctx) : false; },
    error(src) { return get(src).error || null; },
    match,
  };
})();
