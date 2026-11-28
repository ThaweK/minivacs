'use strict';
// vacs-mini.json model. Window/list settings are global; layouts hold only the preset/folder/station structure.
//
// {
//   "version": 2,
//   "addr": "127.0.0.1:9600", "sourceStation": "", "onTop": true, "showIds": true,
//   "list": { "side": "auto", "width": 170, "rowHeight": 26, "maxRows": 10, "closeOnDial": true },
//   "tiles": { "flow": "auto", "dynamic": false },   // auto | row | column; dynamic = grid when there is room
//   "window": { "x": 100, "y": 100, "w": 300, "h": 118 }, // main panel, saved automatically
//   "layoutMode": "auto",                        // or a layout name to force it
//   "layouts": [                                 // first layout whose "when" is true wins; empty "when" = fallback
//     { "name": "ACC", "when": "pos(EPWW_*_CTR)", "presets": [
//       { "label": "TWR", "kind": "station", "id": "EPWA_TWR", "when": "" },
//       { "label": "APP", "kind": "folder", "when": "", "entries": [
//         { "kind": "sep", "label": "Warszawa", "when": "" },
//         { "kind": "station", "id": "EPWA_TMA_N", "label": "WA N", "when": "online(EPWA_TMA_N)" },
//         { "kind": "position", "id": "EPKK_APP", "label": "KRK", "when": "" } ] } ] } ]
// }
window.VacsConfig = (() => {
  const VERSION = 2;
  const LIST_LIMITS = { width: [100, 600], rowHeight: [18, 60], maxRows: [1, 30] };
  const KINDS = ['station', 'position', 'folder'];
  const ENTRY_KINDS = ['station', 'position', 'sep'];

  const str = (v) => (v == null ? '' : String(v));
  const upper = (v) => str(v).trim().toUpperCase();
  const clampInt = (v, [lo, hi], dflt) => {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
  };

  function defaultConfig() {
    return {
      version: VERSION,
      addr: '127.0.0.1:9600',
      sourceStation: '',
      onTop: true,
      showIds: true,
      list: { side: 'auto', width: 170, rowHeight: 26, maxRows: 10, closeOnDial: true },
      tiles: { flow: 'auto', dynamic: false },
      window: null, // { x, y, w, h }: position in physical px, inner size in logical px (main panel)
      layoutMode: 'auto',
      layouts: [{ name: 'Default', when: '', presets: [] }],
    };
  }

  function normEntry(e) {
    if (!e || typeof e !== 'object') return null;
    const kind = ENTRY_KINDS.includes(e.kind) ? e.kind : 'station';
    if (kind === 'sep') return { kind, label: str(e.label).trim(), when: str(e.when).trim() };
    const id = upper(e.id);
    return id ? { kind, id, label: str(e.label).trim(), when: str(e.when).trim() } : null;
  }

  function normPreset(p) {
    if (!p || typeof p !== 'object') return null;
    const kind = KINDS.includes(p.kind) ? p.kind : 'station';
    const out = { label: str(p.label).trim(), kind, id: kind === 'folder' ? '' : upper(p.id), when: str(p.when).trim() };
    out.entries = kind === 'folder' && Array.isArray(p.entries) ? p.entries.map(normEntry).filter(Boolean) : [];
    return out;
  }

  const isEmptyPreset = (p) => (p.kind === 'folder' ? !p.entries.length && !p.label : !p.id);

  function uniqueNames(layouts) {
    const seen = new Set();
    layouts.forEach((l, i) => {
      let name = l.name || `Layout ${i + 1}`;
      let n = 2;
      while (seen.has(name.toLowerCase())) name = `${l.name || 'Layout'} ${n++}`;
      seen.add(name.toLowerCase());
      l.name = name;
    });
  }

  // Accepts v2 configs and the v1 localStorage settings (single preset list).
  function normalize(raw) {
    const s = defaultConfig();
    if (!raw || typeof raw !== 'object') return s;
    if (typeof raw.addr === 'string' && raw.addr.trim()) s.addr = raw.addr.trim();
    if (typeof raw.sourceStation === 'string') s.sourceStation = upper(raw.sourceStation);
    if (typeof raw.onTop === 'boolean') s.onTop = raw.onTop;
    if (typeof raw.showIds === 'boolean') s.showIds = raw.showIds;
    if (raw.list && typeof raw.list === 'object') {
      const l = raw.list;
      s.list = {
        side: ['auto', 'right', 'left', 'below'].includes(l.side) ? l.side : 'auto',
        width: clampInt(l.width, LIST_LIMITS.width, s.list.width),
        rowHeight: clampInt(l.rowHeight, LIST_LIMITS.rowHeight, s.list.rowHeight),
        maxRows: clampInt(l.maxRows, LIST_LIMITS.maxRows, s.list.maxRows),
        closeOnDial: l.closeOnDial !== false,
      };
    }
    if (raw.tiles && typeof raw.tiles === 'object') {
      s.tiles = {
        flow: ['auto', 'row', 'column'].includes(raw.tiles.flow) ? raw.tiles.flow : 'auto',
        dynamic: raw.tiles.dynamic === true,
      };
    }
    const w = raw.window;
    if (w && typeof w === 'object' && [w.x, w.y, w.w, w.h].every(Number.isFinite) && w.w >= 40 && w.h >= 80) {
      s.window = { x: Math.round(w.x), y: Math.round(w.y), w: Math.round(w.w), h: Math.round(w.h) };
    }
    const normPresets = (list) => (Array.isArray(list) ? list : [])
      .map(normPreset).filter((p) => p && !isEmptyPreset(p));
    if (Array.isArray(raw.layouts) && raw.layouts.length) {
      s.layouts = raw.layouts.filter((l) => l && typeof l === 'object').map((l) => ({
        name: str(l.name).trim(),
        when: str(l.when).trim(),
        presets: normPresets(l.presets),
      }));
      if (!s.layouts.length) s.layouts = defaultConfig().layouts;
    } else if (Array.isArray(raw.presets)) {
      s.layouts = [{ name: 'Default', when: '', presets: normPresets(raw.presets) }];
    }
    uniqueNames(s.layouts);
    const mode = str(raw.layoutMode).trim();
    s.layoutMode = s.layouts.some((l) => l.name === mode) ? mode : 'auto';
    return s;
  }

  // ---- folder entries <-> text (settings textarea)
  //   EPWA_TWR Okecie TWR            station + label
  //   pos:EPKK_APP KRK APP           position
  //   "LKAA NL" Praha N              ID containing spaces, in double quotes
  //   ---                            thin separator line
  //   --- Warszawa ---               separator with text
  //   <any line> if <condition>      shown only when the condition is true
  function entriesToText(list) {
    return list.map((e) => {
      let line;
      if (e.kind === 'sep') line = e.label ? `--- ${e.label} ---` : '---';
      // IDs with spaces (vacs has some, e.g. "LKAA NL") are written in double quotes.
      else line = (e.kind === 'position' ? 'pos:' : '') + (/\s/.test(e.id) ? `"${e.id}"` : e.id) + (e.label ? ' ' + e.label : '');
      return e.when ? `${line} if ${e.when}` : line;
    }).join('\n');
  }

  function textToEntries(text) {
    return str(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
      let body = line;
      let when = '';
      const m = line.match(/^(.*?)\s+if\s+(.+)$/i);
      if (m) { body = m[1].trim(); when = m[2].trim(); }
      if (/^-{3,}/.test(body)) {
        return { kind: 'sep', label: body.replace(/^-+/, '').replace(/-+$/, '').trim(), when };
      }
      const mm = body.match(/^(pos:|stn:)?(?:"([^"]*)"|(\S+))\s*(.*)$/i);
      if (!mm) return null;
      const kind = mm[1] && mm[1].toLowerCase() === 'pos:' ? 'position' : 'station';
      const id = (mm[2] !== undefined ? mm[2] : mm[3]).trim().replace(/\s+/g, ' ').toUpperCase();
      return id ? { kind, id, label: mm[4].trim(), when } : null;
    }).filter(Boolean);
  }

  // Entries after conditions; separators whose section ended up empty are dropped,
  // as are leading plain lines and trailing separators.
  function visibleEntries(entries, test) {
    const out = [];
    entries.forEach((e) => {
      if (!test(e.when)) return;
      if (e.kind === 'sep') {
        while (out.length && out[out.length - 1].kind === 'sep') out.pop();
      }
      out.push(e);
    });
    while (out.length && out[out.length - 1].kind === 'sep') out.pop();
    if (out.length && out[0].kind === 'sep' && !out[0].label) out.shift();
    return out;
  }

  return { VERSION, LIST_LIMITS, defaultConfig, normalize, normPreset, entriesToText, textToEntries, visibleEntries, clampInt, isEmptyPreset };
})();
