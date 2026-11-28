'use strict';
// vacs mini — compact remote panel for vacs (Remote Control API, ws://<addr>/ws).
// Docs: https://docs.vacs.network/advanced/remote-api/
// The API has no backward-compatibility guarantee, so everything below parses payloads defensively.

(() => {
  // ------------------------------------------------------------------ constants
  const CFG = window.VacsConfig;
  const COND = window.VacsCond;
  const LS_KEY = 'vacsMini.config.v2';      // browser fallback only; Tauri uses vacs-mini.json
  const LS_KEY_V1 = 'vacsMini.settings.v1'; // old settings, migrated on first run
  const INVOKE_TIMEOUT_MS = 12000;
  const RECONNECT_MS = 2000;
  const PING_MS = 15000;
  const REJECT_FLASH_MS = 2500;
  const LOG_LINES = 80;

  const SIZE_MAIN = [300, 118];
  const SIZE_CFG = [340, 620];
  const FOLDER_LABEL = 'folder';     // Tauri window label of the folder list (tauri.conf.json)
  const FOLDER_HEAD_H = 18;          // keep in sync with .fhead in style.css
  const FOLDER_GAP = 2;
  const SEP_H = 7;                   // keep in sync with .fsep in style.css
  const SEP_TEXT_H = 14;             // keep in sync with .fsep.text in style.css
  const LIST_LIMITS = CFG.LIST_LIMITS;
  const SEARCH = 'search';           // S.openFolder value while the station search list is open
  const SEARCH_H = 22;               // search field + gap, keep in sync with .fsearch in style.css
  const SEARCH_MAX = 60;             // rows shown in the search list

  const SUBSCRIBE = [
    'signaling:connected', 'signaling:disconnected', 'signaling:reconnecting',
    'signaling:client-list', 'signaling:client-connected', 'signaling:client-disconnected',
    'signaling:station-list', 'signaling:station-changes',
    'signaling:call-invitation', 'signaling:accept-incoming-call', 'signaling:outgoing-call',
    'signaling:call-update', 'signaling:call-reject', 'signaling:call-end', 'signaling:force-call-end',
    'signaling:client-not-found', 'signaling:ambiguous-position',
    'webrtc:call-connected', 'webrtc:call-disconnected', 'webrtc:call-reconnecting',
    'webrtc:call-degraded', 'webrtc:call-error',
    'error',
  ];

  // ------------------------------------------------------------------ Tauri (optional: page also runs in a browser)
  const T = window.__TAURI__ || null;
  const appWin = T && T.window && T.window.getCurrentWindow ? T.window.getCurrentWindow() : null;
  const LogicalSize = T && ((T.dpi && T.dpi.LogicalSize) || (T.window && T.window.LogicalSize));
  const PhysicalPosition = T && ((T.dpi && T.dpi.PhysicalPosition) || (T.window && T.window.PhysicalPosition));
  const EventApi = T && T.event;

  function setWinSize([w, h]) {
    if (!appWin || !LogicalSize) return Promise.resolve();
    return appWin.setSize(new LogicalSize(Math.round(w), Math.round(h))).catch(() => {});
  }

  async function getWinSize() {
    if (!appWin) return null;
    try {
      const f = await appWin.scaleFactor();
      const s = (await appWin.innerSize()).toLogical(f);
      return [s.width, s.height];
    } catch (_) {
      return null;
    }
  }

  // ------------------------------------------------------------------ config (vacs-mini.json)
  const hasInvoke = !!(T && T.core && T.core.invoke);
  let settings = CFG.defaultConfig();
  const cfgFile = { path: '', error: '' }; // config file location and its parse error, if any
  const addrOverride = new URLSearchParams(location.search).get('addr'); // browser testing only, not saved

  function readLocal(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { return null; }
  }

  async function loadConfig() {
    cfgFile.error = '';
    if (!hasInvoke) {
      settings = CFG.normalize(readLocal(LS_KEY) || readLocal(LS_KEY_V1));
      return;
    }
    let r;
    try {
      r = await T.core.invoke('config_load');
    } catch (e) {
      cfgFile.error = `config_load: ${e}`;
      settings = CFG.normalize(null);
      return;
    }
    cfgFile.path = r.path || '';
    if (r.text == null) {
      // First run: migrate the old browser-storage settings into a new vacs-mini.json.
      settings = CFG.normalize(readLocal(LS_KEY_V1));
      await saveConfig();
      return;
    }
    let raw = null;
    try { raw = JSON.parse(r.text); } catch (e) { cfgFile.error = `vacs-mini.json is not valid JSON: ${e.message}`; }
    settings = CFG.normalize(raw);
  }

  async function saveConfig() {
    const text = JSON.stringify(settings, null, 2) + '\n';
    if (!hasInvoke) {
      localStorage.setItem(LS_KEY, text);
      return true;
    }
    try {
      cfgFile.path = await T.core.invoke('config_save', { text });
      cfgFile.error = '';
      return true;
    } catch (e) {
      setStatus(`Config not saved: ${e}`, true, 8000);
      return false;
    }
  }

  // ------------------------------------------------------------------ state
  const S = {
    ws: 'closed',          // closed | connecting | open
    conn: 'disconnected',  // vacs signaling state
    session: null,
    clientId: null,
    defaultSources: [],
    stations: [],
    clients: [],
    calls: new Map(),      // callId -> call
    flash: new Map(),      // party key -> until (ms)
    openFolder: null,      // index (in the active layout) of the preset whose folder list is open, or SEARCH
    searchQ: '',           // text in the station search list
    searchFocus: 0,        // bumped on every open, so the list focuses its field once
    searchSet: 0,          // bumped when the main window changes the search text (the view then takes it)
    layoutName: null,      // active layout at the last render
    status: '',
    statusErr: false,
    statusUntil: 0,
  };

  // ------------------------------------------------------------------ helpers
  const up = (v) => String(v == null ? '' : v).toUpperCase();
  const $ = (id) => document.getElementById(id);

  // ---- conditions and layouts (see cond.js / config.js)
  function condCtx() {
    const client = S.session && S.session.client;
    const ds = window.VACS_IDS || {};
    const me = up(client && client.positionId);
    const own = S.stations.filter((s) => s.own).map((s) => up(s.id));
    const stations = S.stations.map((s) => up(s.id));
    const positions = S.clients.map((c) => up(c.positionId)).filter(Boolean);
    return {
      connected: S.conn === 'connected',
      pos: me,
      profile: up(S.session && S.session.profile && S.session.profile.id),
      cid: up(S.clientId),
      own,
      stations,
      positions,
      knownStations: ds.stations || [],
      owner: COND.makeOwner({ chains: ds.chains, parents: ds.parents, positions: me ? positions.concat([me]) : positions, me, own, online: stations }),
    };
  }

  const loggedCondErrors = new Set();
  function logOnce(text) {
    if (loggedCondErrors.has(text)) return;
    loggedCondErrors.add(text);
    log('!', text);
  }
  function condTrue(src, ctx) {
    if (!src) return true;
    const err = COND.error(src);
    if (err && !loggedCondErrors.has(src)) { loggedCondErrors.add(src); log('!', `condition "${src}": ${err}`); }
    return COND.test(src, ctx || condCtx());
  }

  // Manual mode forces a layout; auto picks the first layout whose condition holds, then the first
  // layout without a condition, then the first layout.
  function activeLayout(ctx) {
    const list = settings.layouts;
    if (settings.layoutMode !== 'auto') {
      const forced = list.find((l) => l.name === settings.layoutMode);
      if (forced) return forced;
    }
    const c = ctx || condCtx();
    return list.find((l) => l.when && condTrue(l.when, c)) || list.find((l) => !l.when) || list[0];
  }

  const curPresets = () => activeLayout().presets;

  function visibleEntriesOf(f, ctx) {
    const c = ctx || condCtx();
    return f ? CFG.visibleEntries(f.entries, (w) => condTrue(w, c)) : [];
  }

  const targetEntries = (f, ctx) => visibleEntriesOf(f, ctx).filter((e) => e.kind !== 'sep');

  // Presets of the active layout that pass their condition (with their index in the layout).
  function visiblePresets(ctx) {
    const c = ctx || condCtx();
    return curPresets().map((p, i) => ({ p, i })).filter(({ p }) => condTrue(p.when, c)
      && (p.kind === 'folder' ? targetEntries(p, c).length > 0 : !!p.id));
  }

  // Party keys: "S:<station>", "P:<position>", "C:<cid>". Accepts CallTarget, CallSource, ClientInfo-ish or plain strings.
  function keysOf(x) {
    if (x == null) return [];
    if (typeof x === 'string' || typeof x === 'number') {
      const v = up(x);
      return /^\d+$/.test(v) ? ['C:' + v] : ['S:' + v, 'P:' + v];
    }
    const k = [];
    if (x.station) k.push('S:' + up(x.station));
    if (x.stationId) k.push('S:' + up(x.stationId));
    if (x.position) k.push('P:' + up(x.position));
    if (x.positionId) k.push('P:' + up(x.positionId));
    if (x.client) k.push('C:' + up(x.client));
    if (x.clientId) k.push('C:' + up(x.clientId));
    if (x.id && !k.length) k.push('C:' + up(x.id));
    return k;
  }

  function clientName(cid) {
    const c = S.clients.find((cl) => up(cl.id) === up(cid));
    return c ? (c.positionId || c.displayName || cid) : cid;
  }

  function labelOf(x) {
    if (x == null) return '?';
    if (typeof x !== 'object') return /^\d+$/.test(String(x)) ? clientName(String(x)) : String(x);
    return x.station || x.stationId || x.position || x.positionId
      || (x.client && clientName(x.client)) || (x.clientId && clientName(x.clientId)) || '?';
  }

  function selfKeys() {
    const k = new Set();
    if (S.clientId) k.add('C:' + up(S.clientId));
    const pos = S.session && S.session.client && S.session.client.positionId;
    if (pos) k.add('P:' + up(pos));
    S.stations.filter((s) => s.own).forEach((s) => k.add('S:' + up(s.id)));
    return k;
  }

  function presetKey(p) { return (p.kind === 'position' ? 'P:' : 'S:') + up(p.id); }
  function presetTarget(p) { return p.kind === 'position' ? { position: p.id } : { station: p.id }; }

  function isOnline(p) {
    if (p.kind === 'position') return S.clients.some((c) => up(c.positionId) === up(p.id));
    return S.stations.some((s) => up(s.id) === up(p.id));
  }

  function partyKeys(c) {
    const self = selfKeys();
    const all = new Set();
    const add = (x) => keysOf(x).forEach((k) => { if (!self.has(k)) all.add(k); });
    if (c.dir === 'in') add(c.src);
    c.targets.forEach(add);
    c.invited.forEach(add);
    c.joined.forEach(add);
    return all;
  }

  function joinedKeys(c) {
    const s = new Set();
    c.joined.forEach((x) => keysOf(x).forEach((k) => s.add(k)));
    return s;
  }

  function callParties(c) {
    const self = selfKeys();
    const out = [];
    const seen = new Set();
    const push = (x) => {
      const ks = keysOf(x);
      if (!ks.length || ks.some((k) => self.has(k)) || ks.some((k) => seen.has(k))) return;
      ks.forEach((k) => seen.add(k));
      out.push(labelOf(x));
    };
    if (c.dir === 'in') push(c.src);
    c.joined.forEach(push);
    c.targets.forEach(push);
    c.invited.forEach(push);
    return out;
  }

  function upsertCall(callId, init) {
    let c = S.calls.get(callId);
    if (!c) {
      c = { id: callId, dir: 'out', state: 'ringing', prio: false, src: null, targets: [], invited: [], joined: [], peersUp: new Set(), degraded: false, since: Date.now() };
      S.calls.set(callId, c);
    }
    Object.assign(c, init || {});
    return c;
  }

  // vacs sends invitedTargets as an array of CallTarget, but joinedParticipants as an object
  // { <clientId>: CallTarget }. Both are kept as arrays here; a joined entry also carries its client ID.
  function partyList(x) {
    if (Array.isArray(x)) return x;
    if (x && typeof x === 'object') {
      return Object.entries(x).map(([cid, t]) => (t && typeof t === 'object' ? Object.assign({ client: cid }, t) : { client: cid }));
    }
    return [];
  }

  function mergeTargets(c, list) {
    partyList(list).forEach((t) => {
      const ks = keysOf(t);
      if (!c.targets.some((x) => keysOf(x).some((k) => ks.includes(k)))) c.targets.push(t);
    });
  }

  function setStatus(text, isErr, ms) {
    S.status = text || '';
    S.statusErr = !!isErr;
    S.statusUntil = ms ? Date.now() + ms : 0;
    render();
  }

  function problemText(e) {
    if (!e) return 'error';
    if (typeof e === 'string') return e;
    return e.detail || e.title || e.message || e.type || 'error';
  }

  // ------------------------------------------------------------------ debug log
  const logLines = [];
  function log(dir, obj) {
    const t = new Date().toISOString().slice(11, 19) + 'Z';
    let txt;
    try { txt = typeof obj === 'string' ? obj : JSON.stringify(obj); } catch (_) { txt = String(obj); }
    logLines.push(`${t} ${dir} ${txt}`);
    if (logLines.length > LOG_LINES) logLines.shift();
    if (!$('cfg').hidden) renderLog();
  }
  function renderLog() {
    const el = $('log');
    el.textContent = logLines.join('\n');
    el.scrollTop = el.scrollHeight;
  }

  // ------------------------------------------------------------------ websocket
  let ws = null;
  let seq = 0;
  const pending = new Map();
  let reconnectTimer = null;
  let pingTimer = null;

  function wsUrl() {
    const a = (addrOverride || settings.addr).trim().replace(/^wss?:\/\//i, '').replace(/\/ws\/?$/i, '').replace(/\/+$/, '');
    return `ws://${a.includes(':') ? a : a + ':9600'}/ws`;
  }

  function send(obj) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(obj));
    if (obj.type !== 'ping') log('>', obj);
    return true;
  }

  function invoke(cmd, args) {
    return new Promise((resolve, reject) => {
      const id = 'm' + (++seq);
      if (!send({ type: 'invoke', id, cmd, args: args || {} })) {
        reject({ title: 'vacs not reachable' });
        return;
      }
      const timer = setTimeout(() => {
        pending.delete(id);
        reject({ title: `${cmd}: timeout` });
      }, INVOKE_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
    });
  }

  function failPending() {
    pending.forEach((p) => { clearTimeout(p.timer); p.reject({ title: 'connection closed' }); });
    pending.clear();
  }

  function connect() {
    clearTimeout(reconnectTimer);
    if (ws) { const old = ws; ws = null; try { old.close(); } catch (_) { /* ignore */ } }
    S.ws = 'connecting';
    render();
    let sock;
    try {
      sock = new WebSocket(wsUrl());
    } catch (e) {
      scheduleReconnect();
      return;
    }
    ws = sock;
    sock.onopen = async () => {
      if (ws !== sock) return;
      S.ws = 'open';
      setStatus('', false);
      SUBSCRIBE.forEach((ev) => send({ type: 'subscribe', event: ev }));
      clearInterval(pingTimer);
      pingTimer = setInterval(() => send({ type: 'ping' }), PING_MS);
      await refreshSnapshot();
    };
    sock.onmessage = (m) => {
      if (ws !== sock) return;
      let msg;
      try { msg = JSON.parse(m.data); } catch (_) { return; }
      handleMessage(msg);
    };
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null;
      clearInterval(pingTimer);
      failPending();
      resetSession();
      S.ws = 'closed';
      render();
      scheduleReconnect();
    };
    sock.onerror = () => { /* onclose follows */ };
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, RECONNECT_MS);
  }

  function resetSession() {
    S.conn = 'disconnected';
    S.session = null;
    S.stations = [];
    S.clients = [];
    S.calls.clear();
  }

  function handleMessage(msg) {
    if (msg.type === 'pong') return;
    log('<', msg);
    if (msg.type === 'response') {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.data); else p.reject(msg.error);
      return;
    }
    if (msg.type === 'event') {
      const h = EVENTS[msg.name];
      if (h) {
        try { h(msg.payload); } catch (e) { log('!', `handler ${msg.name}: ${e.message}`); }
        render();
      }
    }
  }

  // ------------------------------------------------------------------ snapshot
  let snapTimer = null;
  function refreshSnapshotSoon() {
    clearTimeout(snapTimer);
    snapTimer = setTimeout(refreshSnapshot, 300);
  }

  async function refreshSnapshot() {
    try {
      const s = await invoke('remote_get_session_state');
      if (!s || typeof s !== 'object') return;
      S.conn = s.connectionState || 'disconnected';
      S.session = s.sessionInfo || null;
      S.clientId = s.clientId || (S.session && S.session.client && S.session.client.id) || null;
      S.defaultSources = Array.isArray(s.defaultCallSources) ? s.defaultCallSources : [];
      S.stations = Array.isArray(s.stations) ? s.stations : [];
      S.clients = Array.isArray(s.clients) ? s.clients : [];
      if (S.conn !== 'connected') S.calls.clear();
      render();
    } catch (e) {
      setStatus(problemText(e), true, 5000);
    }
  }

  // ------------------------------------------------------------------ events
  function endCallLocal(callId) {
    S.calls.delete(callId);
  }

  const EVENTS = {
    'signaling:connected': (p) => {
      S.conn = 'connected';
      if (p) {
        S.session = p;
        if (Array.isArray(p.defaultCallSources)) S.defaultSources = p.defaultCallSources;
        if (p.client && p.client.id) S.clientId = p.client.id;
      }
      refreshSnapshotSoon();
    },
    'signaling:disconnected': () => { S.conn = 'disconnected'; S.calls.clear(); S.stations = []; S.clients = []; },
    'signaling:reconnecting': () => { S.conn = 'connecting'; },

    'signaling:client-list': (p) => { if (Array.isArray(p)) S.clients = p; },
    'signaling:client-connected': (p) => {
      if (!p || !p.id) return;
      S.clients = S.clients.filter((c) => up(c.id) !== up(p.id)).concat([p]);
    },
    'signaling:client-disconnected': (cid) => { S.clients = S.clients.filter((c) => up(c.id) !== up(cid)); },
    'signaling:station-list': (p) => { if (Array.isArray(p)) S.stations = p; },
    'signaling:station-changes': () => refreshSnapshotSoon(),

    'signaling:call-invitation': (p) => {
      if (!p || !p.callId) return;
      const mine = p.source && S.clientId && up(p.source.clientId) === up(S.clientId);
      const c = upsertCall(p.callId, {
        dir: mine ? 'out' : 'in',
        prio: !!p.prio,
        src: p.source || null,
        invited: partyList(p.invitedTargets),
        joined: partyList(p.joinedParticipants),
      });
      if (p.target) mergeTargets(c, [p.target]);
    },
    'signaling:outgoing-call': (p) => {
      if (!p || !p.callId) return;
      const c = upsertCall(p.callId, { prio: !!p.prio });
      if (!c.src) c.src = p.source || null;
      mergeTargets(c, p.targets);
    },
    'signaling:accept-incoming-call': (callId) => {
      const c = S.calls.get(callId);
      if (c) c.state = 'active';
    },
    'signaling:call-update': (p) => {
      if (!p || !p.callId) return;
      const c = S.calls.get(p.callId);
      if (!c) return;
      c.invited = partyList(p.invitedTargets);
      c.joined = partyList(p.joinedParticipants);
      if (c.dir === 'out') {
        const self = selfKeys();
        const others = c.joined.filter((x) => !keysOf(x).some((k) => self.has(k)));
        if (others.length) c.state = 'active';
      }
    },
    'signaling:call-reject': (p) => {
      if (!p || !p.callId) return;
      const c = S.calls.get(p.callId);
      const rejected = new Set();
      partyList(p.targets).forEach((t) => keysOf(t).forEach((k) => rejected.add(k)));
      const until = Date.now() + REJECT_FLASH_MS;
      rejected.forEach((k) => S.flash.set(k, until));
      setTimeout(render, REJECT_FLASH_MS + 50);
      if (!c) return;
      const keep = (x) => !keysOf(x).some((k) => rejected.has(k));
      c.targets = c.targets.filter(keep);
      c.invited = c.invited.filter(keep);
      if (c.dir === 'out' && c.state !== 'active' && !c.targets.length && !c.invited.length) endCallLocal(c.id);
      setStatus(`Rejected: ${partyList(p.targets).map(labelOf).join(', ')}`, true, 4000);
    },
    'signaling:call-end': (callId) => endCallLocal(callId),
    'signaling:force-call-end': (callId) => endCallLocal(callId),
    'signaling:client-not-found': (cid) => setStatus(`Client not found: ${cid}`, true, 4000),
    'signaling:ambiguous-position': (ids) => setStatus(`Ambiguous position: ${[].concat(ids || []).join(', ')}`, true, 5000),

    'webrtc:call-connected': (p) => {
      const c = p && S.calls.get(p.callId);
      if (!c) return;
      c.state = 'active';
      c.degraded = false;
      if (p.peerId) c.peersUp.add(p.peerId);
    },
    'webrtc:call-disconnected': (p) => {
      const c = p && S.calls.get(p.callId);
      if (!c) return;
      if (p.peerId) c.peersUp.delete(p.peerId);
      c.degraded = true;
    },
    'webrtc:call-reconnecting': (p) => { const c = p && S.calls.get(p.callId); if (c) c.degraded = true; },
    'webrtc:call-degraded': (p) => { const c = p && S.calls.get(p.callId); if (c) c.degraded = true; },
    'webrtc:call-error': (p) => {
      if (!p) return;
      setStatus(`Call error: ${p.reason || 'unknown'}`, true, 5000);
      if (p.callEnded) endCallLocal(p.callId);
    },
    'error': (p) => setStatus(problemText(p), true, 5000),
  };

  // ------------------------------------------------------------------ actions
  function mySource(withStation) {
    const src = { clientId: S.clientId };
    const pos = S.session && S.session.client && S.session.client.positionId;
    if (pos) src.positionId = pos;
    if (withStation) {
      const own = S.stations.find((s) => s.own);
      const st = up(settings.sourceStation) || S.defaultSources[0] || (own && own.id);
      if (st) src.stationId = st;
    }
    return src;
  }

  async function dial(p, prio) {
    if (!p.id) return;
    if (S.conn !== 'connected') { setStatus('vacs not connected to network', true, 3000); return; }
    const args = { targets: [presetTarget(p)], source: mySource(true), prio: !!prio };
    let callId;
    try {
      callId = await invoke('signaling_invite_to_call', args);
    } catch (e) {
      const invalid = e && typeof e.type === 'string' && e.type.endsWith(':invalid-argument');
      if (invalid && args.source.stationId && !settings.sourceStation) {
        // Auto-picked source station was refused: retry without it.
        args.source = mySource(false);
        try { callId = await invoke('signaling_invite_to_call', args); } catch (e2) { setStatus(problemText(e2), true, 5000); return; }
      } else {
        setStatus(problemText(e), true, 5000);
        return;
      }
    }
    if (typeof callId === 'string') {
      const c = upsertCall(callId, S.calls.has(callId) ? {} : { dir: 'out', prio: !!prio, src: args.source });
      mergeTargets(c, args.targets);
      render();
    }
  }

  async function accept(c) {
    try {
      await invoke('signaling_accept_call', { callId: c.id });
      const cc = S.calls.get(c.id);
      if (cc) cc.state = 'active';
      render();
    } catch (e) { setStatus(problemText(e), true, 5000); }
  }

  async function endCall(c) {
    try {
      await invoke('signaling_end_call', { callId: c.id });
      endCallLocal(c.id);
      render();
    } catch (e) { setStatus(problemText(e), true, 5000); }
  }

  async function dropTarget(c, p) {
    try {
      await invoke('signaling_drop_target', { callId: c.id, target: presetTarget(p) });
      const key = presetKey(p);
      const keep = (x) => !keysOf(x).includes(key);
      c.targets = c.targets.filter(keep);
      c.invited = c.invited.filter(keep);
      render();
    } catch (e) { setStatus(problemText(e), true, 5000); }
  }

  function ringingCalls() {
    return [...S.calls.values()]
      .filter((c) => c.dir === 'in' && c.state === 'ringing')
      .sort((a, b) => (b.prio - a.prio) || (a.since - b.since));
  }

  function currentCall() {
    const list = [...S.calls.values()];
    return list.find((c) => c.state === 'active') || list.find((c) => c.dir === 'out') || null;
  }

  function callForPreset(p) {
    if (!p.id) return null;
    const key = presetKey(p);
    const list = [...S.calls.values()].filter((c) => partyKeys(c).has(key));
    return list.find((c) => c.dir === 'in' && c.state === 'ringing') || list[0] || null;
  }

  // Station/position target (preset or folder entry): call / answer / end.
  // Returns true when it started a call or answered one (used to auto-close the folder list).
  function activate(p, prio) {
    if (!p || !p.id) return false;
    const c = callForPreset(p);
    if (!c) { dial(p, prio); return true; }
    if (c.dir === 'in' && c.state === 'ringing') { accept(c); return true; }
    // Target is part of the current call: drop it from a conference, or end a 1:1 call.
    if (callParties(c).length > 1) dropTarget(c, p); else endCall(c);
    return false;
  }

  function onPresetClick(i, prio) {
    if (!visiblePresets().some((x) => x.i === i)) return;
    const p = curPresets()[i];
    if (p.kind === 'folder') { toggleFolder(i); return; }
    activate(p, prio);
  }

  const openFolderPreset = () => {
    if (S.openFolder === SEARCH) return searchPreset();
    return S.openFolder == null ? null : curPresets()[S.openFolder] || null;
  };

  // ---- station search: every station vacs reports online (except my own), matched on ID and profile key label
  function searchPreset() {
    const words = up(S.searchQ).split(/\s+/).filter(Boolean);
    const labels = profileStations();
    const hits = [];
    S.stations.forEach((st) => {
      if (st.own) return;
      const id = up(st.id);
      const label = up(labels.get(id) || '');
      const hay = `${id} ${label}`;
      if (!words.every((w) => hay.includes(w))) return;
      const w0 = words[0] || '';
      const rank = !w0 ? 0 : (id === w0 ? 0 : id.startsWith(w0) || id.slice(2).startsWith(w0) || id.includes('_' + w0) ? 1 : label.startsWith(w0) ? 2 : 3);
      hits.push({ rank, entry: { kind: 'station', id, label: label || id, when: '' } });
    });
    hits.sort((a, b) => (a.rank - b.rank) || a.entry.id.localeCompare(b.entry.id));
    return { label: 'SEARCH', kind: 'folder', id: '', when: '', search: true, entries: hits.slice(0, SEARCH_MAX).map((h) => h.entry) };
  }

  let searchShown = []; // rows of the search list as last sent to the view

  function openSearch() {
    if (S.openFolder === SEARCH) { closeFolder(); return; }
    S.searchQ = '';
    S.searchFocus++;
    S.searchSet++;
    openFolder(SEARCH);
  }

  // Search list already open: put the cursor back into its field.
  async function focusSearch() {
    S.searchFocus++;
    syncFolder();
    const fw = await getFolderWin();
    if (fw && fw.setFocus) fw.setFocus().catch(() => {});
  }

  function onSearchInput(q) {
    S.searchQ = String(q || '');
    syncFolder();
  }

  // idx = index in the folder payload (visible entries, separators included).
  function onEntryClick(idx, prio) {
    // search: use the rows the list is showing (the station list may have changed since)
    const e = (S.openFolder === SEARCH ? searchShown : visibleEntriesOf(openFolderPreset()))[idx];
    if (!e || e.kind === 'sep') return;
    if (activate(e, prio) && settings.list.closeOnDial) closeFolder();
  }

  function onPrimary() {
    const ring = ringingCalls();
    if (ring.length) { accept(ring[0]); return; }
    const cur = currentCall();
    if (cur) endCall(cur);
  }

  // vacs has no "decline": signaling_end_call from the callee is a no-op on the server for a ringing call
  // (only the caller can cancel it). The secondary button therefore only ends the current active call.
  function onSecondary() {
    const cur = currentCall();
    if (ringingCalls().length && cur && cur.state === 'active') endCall(cur);
  }

  // ------------------------------------------------------------------ render
  function presetState(p) {
    const key = presetKey(p);
    const flashUntil = S.flash.get(key);
    if (flashUntil && flashUntil > Date.now()) return { cls: 'rej', sub: 'REJ' };
    if (flashUntil) S.flash.delete(key);
    const c = callForPreset(p);
    if (c) {
      if (c.dir === 'in' && c.state === 'ringing') return { cls: 'ring' + (c.prio ? ' prio' : ''), sub: c.prio ? 'PRIO' : 'CALL' };
      if (c.state === 'active') {
        const jk = joinedKeys(c);
        const joined = c.dir === 'in' || jk.size === 0 || jk.has(key);
        if (joined) return { cls: 'active', sub: c.degraded ? 'DEGR' : 'CONN' };
      }
      return { cls: 'calling', sub: c.prio ? 'PRIO…' : 'CALLING' };
    }
    return { cls: isOnline(p) ? 'online' : '', sub: null };
  }

  // Folder button shows the most urgent state of its entries.
  function stateRank(cls) {
    if (cls.startsWith('ring')) return cls.includes('prio') ? 6 : 5;
    return { active: 4, calling: 3, rej: 2, online: 1 }[cls] || 0;
  }

  function folderState(p, ctx) {
    const list = targetEntries(p, ctx);
    let best = null;
    let online = 0;
    list.forEach((e) => {
      const st = presetState(e);
      if (isOnline(e)) online++;
      if (!best || stateRank(st.cls) > stateRank(best.cls)) best = st;
    });
    const count = `▸ ${online}/${list.length}`;
    const open = openFolderPreset() === p ? ' open' : '';
    if (!best || stateRank(best.cls) <= 1) return { cls: 'folder' + (online ? ' online' : '') + open, sub: count };
    return { cls: best.cls + ' folder' + open, sub: `${best.sub} ▸` };
  }

  // payload entries: { sep: true, label } or { label, sub, cls }
  function folderPayload() {
    const f = openFolderPreset();
    if (!f) return null;
    const out = {
      title: f.search ? `SEARCH · ${f.entries.length >= SEARCH_MAX ? SEARCH_MAX + '+' : f.entries.length}` : (f.label || 'Folder'),
      rowHeight: settings.list.rowHeight,
      entries: visibleEntriesOf(f).map((e) => {
        if (e.kind === 'sep') return { sep: true, label: e.label };
        const st = presetState(e);
        // search rows always show the station ID next to its profile label
        const idSub = (f.search || settings.showIds) && e.label && e.label !== e.id ? e.id : '';
        return { label: e.label || e.id, sub: st.sub || idSub, cls: st.cls };
      }),
    };
    if (f.search) {
      out.search = { q: S.searchQ, set: S.searchSet, focus: S.searchFocus };
      searchShown = f.entries;
    }
    return out;
  }

  function render() {
    // title bar
    const dot = $('dot');
    dot.className = 'dot ' + (S.ws === 'open' ? (S.conn === 'connected' ? 'connected' : (S.conn === 'connecting' ? 'connecting' : 'wsonly')) : (S.ws === 'connecting' ? 'connecting' : ''));
    const ctx = condCtx();
    const layout = activeLayout(ctx);
    const used = visiblePresets(ctx);
    // Layout switched (login changed) or the open folder got hidden by its condition: close the list.
    if (S.layoutName !== layout.name) {
      S.layoutName = layout.name;
      if (S.openFolder != null && S.openFolder !== SEARCH) dropFolder();
    } else if (S.openFolder != null && S.openFolder !== SEARCH && !used.some((x) => x.i === S.openFolder)) {
      dropFolder();
    }
    const pos = S.session && S.session.client && (S.session.client.positionId || S.session.client.displayName);
    const who = S.ws !== 'open' ? 'vacs — offline' : (S.conn === 'connected' ? (pos || S.clientId || 'vacs') : `vacs — ${S.conn}`);
    const lay = settings.layouts.length > 1 || settings.layoutMode !== 'auto'
      ? ` · ${layout.name}${settings.layoutMode !== 'auto' ? ' (manual)' : ''}` : '';
    $('me').textContent = who + lay;
    $('btnPin').classList.toggle('on', !!settings.onTop);
    $('btnPin').hidden = !appWin;
    $('btnClose').hidden = !appWin;

    // presets
    const box = $('presets');
    box.textContent = '';
    if (!used.length) {
      const b = document.createElement('button');
      b.className = 'preset online';
      b.innerHTML = '<span class="lbl"></span><span class="sub">click the gear icon</span>';
      b.querySelector('.lbl').textContent = layout.presets.length ? `Nothing visible in ${layout.name}` : `Set up ${layout.name}`;
      b.onclick = openCfg;
      box.appendChild(b);
    }
    used.forEach(({ p, i }) => {
      const isFolder = p.kind === 'folder';
      let st;
      try {
        st = isFolder ? folderState(p, ctx) : presetState(p);
      } catch (e) {
        // one broken tile must not take down the panel and the action button
        logOnce(`tile ${p.label || p.id}: ${e.message}`);
        st = { cls: '', sub: '!' };
      }
      const b = document.createElement('button');
      b.className = 'preset ' + st.cls;
      b.title = isFolder
        ? `${p.label || 'Folder'}: ${targetEntries(p, ctx).map((e) => e.id).join(', ')}`
        : `${p.id}  (click: call / answer / end · right-click: PRIO call)`;
      const lbl = document.createElement('span');
      lbl.className = 'lbl';
      lbl.textContent = isFolder ? (p.label || 'Folder') : (p.label || p.id);
      const sub = document.createElement('span');
      sub.className = 'sub';
      sub.textContent = st.sub || (settings.showIds && p.label ? p.id : '');
      b.append(lbl, sub);
      b.onclick = () => onPresetClick(i, false);
      b.oncontextmenu = (e) => { e.preventDefault(); if (!isFolder) onPresetClick(i, true); };
      box.appendChild(b);
    });
    layoutTiles();

    try { syncFolder(); } catch (e) { logOnce(`folder list: ${e.message}`); }

    // actions
    const prim = $('btnPrimary');
    $('btnSearch').classList.toggle('open', S.openFolder === SEARCH);
    const sec = $('btnSecondary');
    const ring = ringingCalls();
    const cur = currentCall();
    prim.className = 'primary';
    prim.disabled = false;
    prim.title = '';
    sec.hidden = true;
    // Two lines: action word on top, name below. hoverWord replaces the word on hover (CALLING -> CANCEL).
    const setPrimary = (word, name, hoverWord) => {
      prim.textContent = '';
      const a = document.createElement('span');
      a.className = 'act';
      a.textContent = word;
      prim.appendChild(a);
      if (hoverWord) {
        const h = document.createElement('span');
        h.className = 'act hover';
        h.textContent = hoverWord;
        prim.appendChild(h);
      }
      if (name) {
        const n = document.createElement('span');
        n.className = 'who';
        n.textContent = name;
        prim.appendChild(n);
      }
    };
    if (ring.length) {
      const c = ring[0];
      prim.classList.add('answer');
      if (c.prio) prim.classList.add('prio');
      setPrimary(c.prio ? 'PRIO ANSWER' : 'ANSWER', labelOf(c.src) + (ring.length > 1 ? `  +${ring.length - 1}` : ''));
      if (cur && cur.state === 'active') {
        sec.hidden = false;
        sec.textContent = 'END';
        sec.title = `End current call (${callParties(cur).join(', ')})`;
      }
    } else if (cur) {
      prim.classList.add('end');
      const who = callParties(cur).join(', ') || '…';
      if (cur.state === 'active') {
        setPrimary('END', who);
      } else {
        prim.classList.add('calling');
        prim.title = 'Click to cancel the call';
        setPrimary('CALLING', who, 'CANCEL');
      }
    } else {
      prim.disabled = true;
      setPrimary('—', '');
    }

    // status line
    const st = $('status');
    if (S.statusUntil && Date.now() > S.statusUntil) { S.status = ''; S.statusErr = false; S.statusUntil = 0; }
    let text = S.status;
    if (!text) {
      if (S.ws !== 'open') text = `waiting for vacs at ${wsUrl()}`;
      else if (S.conn !== 'connected') text = 'vacs running, not connected to network';
      else text = `${S.stations.length} stations · ${S.clients.length} clients online`;
    }
    st.textContent = text;
    st.className = S.statusErr ? 'err' : '';
  }

  // status timeouts and flash expiry need a periodic refresh
  setInterval(() => { if (S.statusUntil || S.flash.size) render(); }, 1000);

  // ------------------------------------------------------------------ folder list
  // Tauri: separate undecorated window "folder" placed next to the panel, so it may extend past it.
  // Browser: in-page panel #folderPanel.
  let folderWin = null;

  async function getFolderWin() {
    if (folderWin || !T || !T.window || !T.window.Window || !T.window.Window.getByLabel) return folderWin;
    try {
      folderWin = await T.window.Window.getByLabel(FOLDER_LABEL);
    } catch (e) {
      folderWin = null;
      log('!', `folder window: ${(e && e.message) || e}`);
    }
    return folderWin;
  }

  // Must match .fwrap layout in style.css: border 1 + padding 3 (x2), header, gap after header.
  // payload entries -> window height; the list part is capped at maxRows station rows and scrolls beyond.
  function folderHeight(entries) {
    const L = settings.list;
    if (S.openFolder === SEARCH) return FOLDER_HEAD_H + SEARCH_H + 10 + L.maxRows * L.rowHeight + (L.maxRows - 1) * FOLDER_GAP;
    const items = entries.length ? entries : [{}];
    const content = items.reduce((h, e) => h + (e.sep ? (e.label ? SEP_TEXT_H : SEP_H) : L.rowHeight), 0)
      + (items.length - 1) * FOLDER_GAP;
    const cap = L.maxRows * L.rowHeight + (L.maxRows - 1) * FOLDER_GAP;
    return FOLDER_HEAD_H + 10 + Math.min(content, cap);
  }

  async function placeFolder() {
    if (S.openFolder == null || !appWin || !PhysicalPosition || !LogicalSize) return;
    const fw = await getFolderWin();
    const f = openFolderPreset();
    if (!fw || !f) return;
    const L = settings.list;
    const w = L.width;
    const h = folderHeight((folderPayload() || { entries: [] }).entries);
    try {
      const sf = await appWin.scaleFactor();
      const pos = await appWin.outerPosition();
      const size = await appWin.outerSize();
      const mon = T.window.currentMonitor ? await T.window.currentMonitor() : null;
      const pw = Math.round(w * sf);
      const ph = Math.round(h * sf);
      const gap = Math.round(FOLDER_GAP * sf);
      const mx0 = mon ? mon.position.x : -1e9;
      const my0 = mon ? mon.position.y : -1e9;
      const mx1 = mon ? mon.position.x + mon.size.width : 1e9;
      const my1 = mon ? mon.position.y + mon.size.height : 1e9;
      let side = L.side;
      if (side === 'auto') side = pos.x + size.width + gap + pw > mx1 ? 'left' : 'right';
      let x;
      let y;
      if (side === 'below') {
        x = pos.x;
        y = pos.y + size.height + gap;
        if (y + ph > my1) y = pos.y - ph - gap; // no room below: open above
      } else {
        x = side === 'left' ? pos.x - pw - gap : pos.x + size.width + gap;
        y = pos.y;
      }
      x = Math.max(mx0, Math.min(x, mx1 - pw));
      y = Math.max(my0, Math.min(y, my1 - ph));
      await fw.setSize(new LogicalSize(w, h));
      await fw.setPosition(new PhysicalPosition(Math.round(x), Math.round(y)));
    } catch (e) {
      log('!', 'placeFolder: ' + ((e && e.message) || e));
    }
  }

  async function openFolder(i) {
    S.openFolder = i;
    render();
    const fw = await getFolderWin();
    if (!fw) {
      setStatus('Folder list window not available (see log)', true, 6000);
      return;
    }
    try {
      await placeFolder();
      await fw.show();
      if (i === SEARCH && fw.setFocus) await fw.setFocus();
    } catch (e) {
      const msg = `folder list: ${(e && e.message) || e}`;
      log('!', msg);
      setStatus(msg, true, 6000);
    }
  }

  // Forget the open folder and hide its window without re-rendering (safe to call from render()).
  function dropFolder() {
    S.openFolder = null;
    getFolderWin().then((fw) => fw && fw.hide()).catch(() => {});
  }

  async function closeFolder() {
    if (S.openFolder == null) return;
    const wasSearch = S.openFolder === SEARCH;
    S.openFolder = null;
    render();
    const fw = await getFolderWin();
    if (fw) { try { await fw.hide(); } catch (_) { /* ignore */ } }
    if (wasSearch && appWin && appWin.setFocus) appWin.setFocus().catch(() => {});
  }

  function toggleFolder(i) {
    if (S.openFolder === i) closeFolder(); else openFolder(i);
  }

  // Push the open folder's state to the list (called from every render).
  function syncFolder() {
    const payload = folderPayload();
    if (appWin && EventApi) {
      if (payload) EventApi.emit('folder:state', payload).catch(() => {});
      return;
    }
    const panel = $('folderPanel');
    if (!payload) { panel.hidden = true; return; }
    const L = settings.list;
    panel.hidden = false;
    panel.style.width = Math.min(L.width, window.innerWidth) + 'px';
    panel.style.height = Math.min(folderHeight(payload.entries), window.innerHeight - 22) + 'px';
    panel.classList.toggle('left', L.side === 'left');
    window.FolderView.render(panel, payload, onEntryClick, closeFolder, onSearchInput);
  }

  // ------------------------------------------------------------------ settings view
  let panelSize = null; // user's panel size, restored when leaving settings

  // ---- ID suggestions: live vacs data first, then the profile, then the bundled dataset (vacs-ids-ep.js)
  // Station keys in the vacs profile: { label: ["B","H"], station_id: "EPWWB_HIGH" } (snake or camel case).
  function profileStations() {
    const out = new Map();
    const walk = (n, depth) => {
      if (!n || typeof n !== 'object' || depth > 40) return;
      if (Array.isArray(n)) { n.forEach((x) => walk(x, depth + 1)); return; }
      const id = n.station_id || n.stationId;
      if (typeof id === 'string' && !out.has(up(id))) {
        const lbl = Array.isArray(n.label) ? n.label.filter(Boolean).join(' ') : (typeof n.label === 'string' ? n.label : '');
        out.set(up(id), lbl);
      }
      Object.values(n).forEach((x) => walk(x, depth + 1));
    };
    walk(S.session && S.session.profile, 0);
    return out;
  }

  const HINT_ORDER = { own: 0, online: 1, profile: 2, dataset: 3 };

  function buildHints() {
    const add = (map, id, tag, note) => {
      const k = up(id);
      if (!k) return;
      const h = map.get(k) || { tags: [], note: '' };
      if (!h.tags.includes(tag)) h.tags.push(tag);
      if (note && !h.note) h.note = note;
      map.set(k, h);
    };
    const ds = window.VACS_IDS || { stations: [], positions: [] };
    const st = new Map();
    S.stations.forEach((s) => add(st, s.id, s.own ? 'own' : 'online'));
    profileStations().forEach((lbl, id) => add(st, id, 'profile', lbl));
    ds.stations.forEach((id) => add(st, id, 'dataset'));
    const pos = new Map();
    S.clients.forEach((c) => { if (c.positionId) add(pos, c.positionId, 'online', c.frequency); });
    ds.positions.forEach((p) => add(pos, p.id, 'dataset', p.f));

    const rank = (h) => Math.min(...h.tags.map((t) => HINT_ORDER[t]));
    const sorted = (map) => [...map.entries()].sort((a, b) => (rank(a[1]) - rank(b[1])) || a[0].localeCompare(b[0]));
    const text = (h) => {
      const t = h.tags.includes('own') ? 'own' : h.tags.includes('online') ? '● online' : h.tags.includes('profile') ? 'profile' : 'dataset';
      return h.note ? `${t} · ${h.note}` : t;
    };
    const fill = (dl, rows) => {
      const el = $(dl);
      el.textContent = '';
      rows.forEach(([value, label]) => {
        const o = document.createElement('option');
        o.value = value;
        o.label = label;
        o.textContent = label;
        el.appendChild(o);
      });
    };
    const stRows = sorted(st).map(([id, h]) => [id, text(h)]);
    const posRows = sorted(pos).map(([id, h]) => [id, text(h)]);
    fill('dlStations', stRows);
    fill('dlPositions', posRows);
    fill('dlAll', stRows.concat(posRows.map(([id, t]) => ['pos:' + id, t])));
  }

  // The settings view edits a draft copy of the config; Save validates and writes vacs-mini.json.
  let draft = null;
  let editIdx = 0; // layout being edited
  const clone = (o) => JSON.parse(JSON.stringify(o));

  function ctxSummary() {
    const c = condCtx();
    return `you: ${c.pos || '—'} · profile ${c.profile || '—'} · own ${c.own.join(', ') || '—'}`;
  }

  // Marks a condition input red with the parse error as tooltip; returns the error (or null).
  function markWhen(input) {
    const err = COND.error(input.value);
    input.classList.toggle('bad', !!err);
    input.title = err || 'Condition, e.g. pos(EPWW_*_CTR) and not covers(EPWA_TWR) — empty = always';
    return err;
  }

  function entriesErrors(text) {
    return CFG.textToEntries(text).filter((e) => e.when && COND.error(e.when))
      .map((e) => `${e.kind === 'sep' ? `--- ${e.label} ---` : e.id}: ${COND.error(e.when)}`);
  }

  function markEntries(ta) {
    const errs = entriesErrors(ta.value);
    ta.classList.toggle('bad', errs.length > 0);
    ta.title = errs.join('\n');
    return errs;
  }

  function makePresetItem(p, i, count) {
    const item = document.createElement('div');
    item.className = 'presetItem';
    item.innerHTML = `
      <div class="presetRow">
        <input data-f="label" maxlength="12" placeholder="${i + 1}">
        <select data-f="kind"><option value="station">STN</option><option value="position">POS</option><option value="folder">DIR</option></select>
        <input data-f="id" spellcheck="false" placeholder="e.g. EPWA_TWR">
        <span class="dirHint">entries below &darr;</span>
        <button data-f="up" class="mini" title="Move left / up"${i === 0 ? ' disabled' : ''}>&uarr;</button>
        <button data-f="down" class="mini" title="Move right / down"${i === count - 1 ? ' disabled' : ''}>&darr;</button>
        <button data-f="del" class="mini" title="Remove tile">&#10005;</button>
      </div>
      <input data-f="when" class="whenInput" spellcheck="false" placeholder="show if … (empty = always)">
      <textarea data-f="entries" spellcheck="false" rows="5"
        placeholder="--- Warszawa ---&#10;EPWA_TWR Okecie TWR&#10;EPWA_GND if online(EPWA_GND)&#10;---&#10;pos:EPKK_APP KRK APP"></textarea>
      <div class="addRow">
        <input data-f="add" list="dlAll" spellcheck="false" placeholder="add station / pos:callsign / ---">
        <button data-f="addBtn" title="Add to the list">+</button>
      </div>`;
    const q = (f) => item.querySelector(`[data-f=${f}]`);
    const kindSel = q('kind');
    q('label').value = p.label || '';
    kindSel.value = p.kind || 'station';
    q('id').value = p.id || '';
    q('when').value = p.when || '';
    q('entries').value = CFG.entriesToText(p.entries || []);
    const sync = () => {
      const dir = kindSel.value === 'folder';
      q('id').hidden = dir;
      q('id').setAttribute('list', kindSel.value === 'position' ? 'dlPositions' : 'dlStations');
      item.querySelector('.dirHint').hidden = !dir;
      q('entries').hidden = !dir;
      item.querySelector('.addRow').hidden = !dir;
    };
    const addEntry = () => {
      let v = q('add').value.trim();
      if (!v) return;
      // A suggested ID that contains spaces (e.g. "LKAA NL") is quoted so it is not read as ID + label.
      if (/\s/.test(v) && [...document.querySelectorAll('#dlAll option')].some((o) => o.value === v)) {
        v = v.replace(/^(pos:)?(.*)$/i, (m, pre, id) => `${pre || ''}"${id}"`);
      }
      const ta = q('entries');
      const cur = ta.value.replace(/\s+$/, '');
      ta.value = (cur ? cur + '\n' : '') + v + (v.startsWith('---') ? '' : ' ');
      q('add').value = '';
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length); // ready to type a label
      markEntries(ta);
    };
    q('addBtn').onclick = addEntry;
    q('add').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addEntry(); } };
    q('when').oninput = () => markWhen(q('when'));
    q('entries').oninput = () => markEntries(q('entries'));
    q('up').onclick = () => movePreset(i, -1);
    q('down').onclick = () => movePreset(i, 1);
    q('del').onclick = () => { collectPresets(); draft.layouts[editIdx].presets.splice(i, 1); renderPresetRows(); };
    kindSel.onchange = sync;
    sync();
    markWhen(q('when'));
    markEntries(q('entries'));
    return item;
  }

  function renderPresetRows() {
    const box = $('cfgPresets');
    const list = draft.layouts[editIdx].presets;
    box.textContent = '';
    list.forEach((p, i) => box.appendChild(makePresetItem(p, i, list.length)));
    if (!list.length) {
      const hint = document.createElement('div');
      hint.className = 'emptyHint';
      hint.textContent = 'No tiles yet: use "+ Add tile".';
      box.appendChild(hint);
    }
  }

  function collectPresets() {
    draft.layouts[editIdx].presets = [...$('cfgPresets').querySelectorAll('.presetItem')].map((item) => {
      const q = (f) => item.querySelector(`[data-f=${f}]`);
      const kind = q('kind').value;
      return {
        label: q('label').value.trim().toUpperCase(),
        kind,
        id: kind === 'folder' ? '' : up(q('id').value.trim()),
        when: q('when').value.trim(),
        entries: kind === 'folder' ? CFG.textToEntries(q('entries').value) : [],
      };
    });
  }

  function movePreset(i, d) {
    collectPresets();
    const list = draft.layouts[editIdx].presets;
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    renderPresetRows();
  }

  function collectLayout() {
    const L = draft.layouts[editIdx];
    L.name = $('cfgLayoutName').value.trim() || L.name;
    L.when = $('cfgLayoutWhen').value.trim();
    collectPresets();
  }

  // Mode select: "auto" or a layout index (mapped to the name on save, so renames are safe).
  function modeLayout() {
    const v = $('cfgMode').value;
    return v === 'auto' || v === '' ? null : draft.layouts[+v] || null;
  }

  function fillLayoutSelects(keepMode) {
    const ctx = condCtx();
    const live = activeLayoutOf(draft, ctx);
    const sel = $('cfgLayoutSel');
    sel.textContent = '';
    draft.layouts.forEach((L, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = `${i + 1}. ${L.name}${L === live ? '  ← matches now' : ''}${L.when ? '' : '  (fallback)'}`;
      sel.appendChild(o);
    });
    sel.value = String(editIdx);
    const mode = $('cfgMode');
    mode.textContent = '';
    const auto = document.createElement('option');
    auto.value = 'auto';
    auto.textContent = 'Auto (by conditions)';
    mode.appendChild(auto);
    draft.layouts.forEach((L, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = `Always: ${L.name}`;
      mode.appendChild(o);
    });
    const idx = keepMode ? draft.layouts.indexOf(keepMode) : -1;
    mode.value = idx >= 0 ? String(idx) : 'auto';
  }

  function updateLayoutInfo() {
    const input = $('cfgLayoutWhen');
    const err = markWhen(input);
    const el = $('cfgLayoutInfo');
    if (err) { el.textContent = `✗ ${err}`; el.className = 'whenInfo bad'; return; }
    const v = input.value.trim();
    el.className = 'whenInfo';
    el.textContent = (v ? `now: ${COND.test(v, condCtx()) ? 'TRUE' : 'false'}` : 'fallback (used when no condition matches)') + ` · ${ctxSummary()}`;
  }

  function fillLayout() {
    const L = draft.layouts[editIdx];
    $('cfgLayoutName').value = L.name;
    $('cfgLayoutWhen').value = L.when;
    $('cfgLayoutDel').disabled = draft.layouts.length <= 1;
    $('cfgLayoutUp').disabled = editIdx === 0;
    $('cfgLayoutDown').disabled = editIdx === draft.layouts.length - 1;
    updateLayoutInfo();
    renderPresetRows();
  }

  // Runs a layout list operation, keeping the "Mode" selection on the same layout.
  function layoutOp(fn) {
    const keep = modeLayout();
    collectLayout();
    fn();
    fillLayoutSelects(keep);
    fillLayout();
  }

  function uniqueLayoutName(base) {
    let name = base;
    let n = 2;
    while (draft.layouts.some((l) => l.name.toLowerCase() === name.toLowerCase())) name = `${base} ${n++}`;
    return name;
  }

  function activeLayoutOf(cfg, ctx) {
    return cfg.layouts.find((l) => l.when && COND.test(l.when, ctx)) || cfg.layouts.find((l) => !l.when) || cfg.layouts[0];
  }

  function validateDraft() {
    const errs = [];
    draft.layouts.forEach((L) => {
      const e = COND.error(L.when);
      if (e) errs.push(`${L.name} (layout): ${e}`);
      L.presets.forEach((p, i) => {
        const pe = COND.error(p.when);
        if (pe) errs.push(`${L.name}, tile ${i + 1} ${p.label || p.id}: ${pe}`);
        (p.entries || []).forEach((en) => {
          const ee = COND.error(en.when);
          if (ee) errs.push(`${L.name}, ${p.label || 'folder'}, ${en.kind === 'sep' ? '---' : en.id}: ${ee}`);
        });
      });
    });
    return errs;
  }

  function fillGlobal() {
    $('cfgAddr').value = draft.addr;
    $('cfgSource').value = draft.sourceStation;
    $('cfgTop').checked = !!draft.onTop;
    $('cfgShowIds').checked = !!draft.showIds;
    $('cfgSide').value = draft.list.side;
    $('cfgListW').value = draft.list.width;
    $('cfgListRow').value = draft.list.rowHeight;
    $('cfgListRows').value = draft.list.maxRows;
    $('cfgListClose').checked = !!draft.list.closeOnDial;
    $('cfgTileFlow').value = draft.tiles.flow;
    $('cfgTileDyn').checked = !!draft.tiles.dynamic;
    $('cfgPath').textContent = hasInvoke ? (cfgFile.path || 'vacs-mini.json') : 'browser storage (no config file outside the app)';
    if (T && T.app && T.app.getVersion) {
      T.app.getVersion().then((v) => { $('cfgVersion').textContent = `vacs mini ${v}`; }).catch(() => {});
    }
    $('cfgFileErr').hidden = !cfgFile.error;
    $('cfgFileErr').textContent = cfgFile.error ? `${cfgFile.error} — Save will overwrite the file.` : '';
    $('cfgErr').hidden = true;
  }

  function loadDraft() {
    draft = clone(settings);
    editIdx = Math.max(0, settings.layouts.indexOf(activeLayout()));
    fillGlobal();
    buildHints();
    const forced = settings.layoutMode !== 'auto' ? draft.layouts.find((l) => l.name === settings.layoutMode) : null;
    fillLayoutSelects(forced);
    fillLayout();
  }

  async function openCfg() {
    if (!$('cfg').hidden) return;
    await closeFolder();
    loadDraft();
    $('main').hidden = true;
    $('cfg').hidden = false;
    renderLog();
    panelSize = await getWinSize();
    const [w, h] = panelSize || SIZE_MAIN;
    await setWinSize([Math.max(w, SIZE_CFG[0]), Math.max(h, SIZE_CFG[1])]);
  }

  async function closeCfg() {
    if ($('cfg').hidden) return;
    $('cfg').hidden = true;
    $('main').hidden = false;
    draft = null;
    render();
    await setWinSize(panelSize || SIZE_MAIN);
  }

  async function saveCfg() {
    collectLayout();
    const errs = validateDraft();
    if (errs.length) {
      $('cfgErr').hidden = false;
      $('cfgErr').textContent = `Fix the conditions before saving:\n${errs.join('\n')}`;
      $('cfgErr').scrollIntoView({ block: 'nearest' });
      return;
    }
    const oldAddr = settings.addr;
    const forced = modeLayout();
    draft.addr = $('cfgAddr').value.trim() || '127.0.0.1:9600';
    draft.sourceStation = up($('cfgSource').value.trim());
    draft.onTop = $('cfgTop').checked;
    draft.showIds = $('cfgShowIds').checked;
    draft.list = {
      side: $('cfgSide').value,
      width: CFG.clampInt($('cfgListW').value, LIST_LIMITS.width, settings.list.width),
      rowHeight: CFG.clampInt($('cfgListRow').value, LIST_LIMITS.rowHeight, settings.list.rowHeight),
      maxRows: CFG.clampInt($('cfgListRows').value, LIST_LIMITS.maxRows, settings.list.maxRows),
      closeOnDial: $('cfgListClose').checked,
    };
    draft.tiles = { flow: $('cfgTileFlow').value, dynamic: $('cfgTileDyn').checked };
    draft.window = settings.window; // geometry is tracked live, not edited here
    draft.layoutMode = forced ? forced.name : 'auto';
    settings = CFG.normalize(draft);
    await saveConfig();
    applyOnTop();
    await closeCfg();
    if (settings.addr !== oldAddr) connect();
  }

  async function reloadCfgFile() {
    await loadConfig();
    loadDraft();
    setStatus(cfgFile.error || 'Config reloaded', !!cfgFile.error, 4000);
    render();
  }

  // Conditions help in its own window (Tauri: new webview window; browser: popup).
  async function openHelp() {
    const W = T && T.webviewWindow && T.webviewWindow.WebviewWindow;
    if (!W) {
      window.open('help.html', 'vacsMiniHelp', 'width=520,height=680');
      return;
    }
    try {
      const existing = await W.getByLabel('help');
      if (existing) {
        await existing.show();
        await existing.setFocus();
        return;
      }
      const w = new W('help', {
        url: 'help.html', title: 'vacs mini — config help', width: 520, height: 680, resizable: true, alwaysOnTop: true,
      });
      w.once('tauri://error', (e) => setStatus(`help window: ${e.payload}`, true, 6000));
    } catch (e) {
      setStatus(`help window: ${(e && e.message) || e}`, true, 6000);
    }
  }

  function applyOnTop() {
    if (appWin) appWin.setAlwaysOnTop(!!settings.onTop).catch(() => {});
  }

  // ---- main window position/size -> config (restored by the Rust side before the window is shown)
  let geomTimer = null;
  function scheduleGeomSave() {
    if (!appWin || cfgFile.error || !$('cfg').hidden) return;
    clearTimeout(geomTimer);
    geomTimer = setTimeout(saveGeom, 800);
  }

  async function saveGeom() {
    clearTimeout(geomTimer);
    // Never auto-save over a config file that failed to parse; skip while settings resize the window.
    if (!appWin || cfgFile.error || !$('cfg').hidden) return;
    try {
      if (await appWin.isMinimized()) return;
      const sf = await appWin.scaleFactor();
      const pos = await appWin.outerPosition();
      const size = (await appWin.innerSize()).toLogical(sf);
      const g = { x: pos.x, y: pos.y, w: Math.round(size.width), h: Math.round(size.height) };
      const o = settings.window;
      if (o && o.x === g.x && o.y === g.y && o.w === g.w && o.h === g.h) return;
      settings.window = g;
      await saveConfig();
    } catch (_) { /* ignore */ }
  }

  // ---- tiles: one row / one column, or a dynamic grid that adds rows/columns when there is room
  const TILE_GAP = 4;
  const TILE_ASPECT = 2; // preferred tile width : height

  function applyGrid(box, cols, rows, flow) {
    box.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    box.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
    box.style.gridAutoFlow = flow === 'column' ? 'column' : 'row';
  }

  // True when every tile shows its label in full (not cut to "…" and not clipped at the bottom).
  function labelsFit(box) {
    for (const b of box.children) {
      if (b.scrollHeight > b.clientHeight + 1) return false;
      const l = b.querySelector('.lbl');
      if (l && l.scrollWidth > l.clientWidth + 1) return false;
    }
    return true;
  }

  // Dynamic: try grid shapes from the best-scored down and keep the first where all labels fit;
  // when none fits, drop the grid and fall back to the plain row / column (auto, horizontal or vertical).
  function layoutTiles() {
    const box = $('presets');
    const n = box.children.length;
    if (!n || $('main').hidden) return;
    let flow = settings.tiles.flow;
    if (flow === 'auto') flow = window.innerWidth < window.innerHeight ? 'column' : 'row';
    const plain = flow === 'row' ? [n, 1] : [1, n];
    box.classList.remove('dynamic-off');
    if (settings.tiles.dynamic && n > 1) {
      const W = box.clientWidth;
      const H = box.clientHeight;
      const shapes = [];
      for (let c = 1; c <= n; c++) {
        const r = Math.ceil(n / c);
        if ((c === plain[0] && r === plain[1]) || (r > 1 && Math.ceil(n / r) !== c)) continue; // plain is the fallback; skip shapes with an empty column
        const tw = (W - (c - 1) * TILE_GAP) / c;
        const th = (H - (r - 1) * TILE_GAP) / r;
        if (tw <= 0 || th <= 0) continue;
        shapes.push({ c, r, score: Math.min(tw / TILE_ASPECT, th), waste: c * r - n });
      }
      shapes.sort((x, y) => (y.score - x.score) || (x.waste - y.waste));
      const plainScore = Math.min((W - (plain[0] - 1) * TILE_GAP) / plain[0] / TILE_ASPECT, (H - (plain[1] - 1) * TILE_GAP) / plain[1]);
      for (const s of shapes) {
        if (s.score <= plainScore) break; // the plain row / column is at least as good
        applyGrid(box, s.c, s.r, flow);
        if (labelsFit(box)) return;
      }
      box.classList.add('dynamic-off'); // grid did not fit (or was not better): plain layout
    }
    applyGrid(box, plain[0], plain[1], flow);
  }

  if (window.ResizeObserver) new ResizeObserver(() => layoutTiles()).observe($('presets'));

  // ------------------------------------------------------------------ wiring
  $('btnPrimary').onclick = onPrimary;
  $('btnSearch').onclick = openSearch;
  $('btnSecondary').onclick = onSecondary;
  $('btnCfg').onclick = () => ($('cfg').hidden ? openCfg() : closeCfg());
  // Restore the panel size first so the saved geometry is the panel's, not the settings view's.
  // The Rust side exits the app when the main window is destroyed (also closes the hidden folder window).
  $('btnClose').onclick = async () => {
    if (!appWin) return;
    await closeFolder();
    await closeCfg();
    await saveGeom();
    appWin.close();
  };
  // Resize handles inside the window (right edge, bottom edge, corner grip) resize it via setSize.
  // The native frame drag (Tauri/Windows, just outside the visible edge) goes through the Windows sizing
  // loop, which never goes below the system minimum for captioned windows (~116 px at 100 %; tao keeps
  // WS_CAPTION on frameless windows). setSize is not limited by it, so these handles reach 40 px.
  const MIN_W = 40;
  const MIN_H = 80;
  let resize = null;
  async function pumpResize() {
    if (!resize || resize.busy || !resize.next) return;
    resize.busy = true;
    const size = resize.next;
    resize.next = null;
    await setWinSize(size);
    if (resize) { resize.busy = false; pumpResize(); }
  }
  const endResize = () => {
    if (!resize) return;
    resize = null;
    scheduleGeomSave();
  };
  document.querySelectorAll('.rz').forEach((el) => {
    const dir = el.dataset.dir; // "e", "s" or "se"
    el.hidden = !appWin;
    el.onpointerdown = async (e) => {
      if (e.button !== 0 || !appWin) return;
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* keep resizing without capture */ }
      const x = e.screenX;
      const y = e.screenY;
      const size = (await getWinSize()) || [window.innerWidth, window.innerHeight];
      resize = { dir, x, y, w: size[0], h: size[1], next: null, busy: false };
    };
    el.onpointermove = (e) => {
      if (!resize) return;
      const w = resize.dir.includes('e') ? resize.w + e.screenX - resize.x : resize.w;
      const h = resize.dir.includes('s') ? resize.h + e.screenY - resize.y : resize.h;
      resize.next = [Math.max(MIN_W, Math.round(w)), Math.max(MIN_H, Math.round(h))];
      pumpResize();
    };
    el.onpointerup = endResize;
    el.onpointercancel = endResize;
    el.onlostpointercapture = endResize;
  });
  $('btnPin').onclick = () => { settings.onTop = !settings.onTop; saveConfig(); applyOnTop(); render(); };
  $('cfgSave').onclick = saveCfg;
  $('cfgCancel').onclick = closeCfg;
  $('cfgReload').onclick = reloadCfgFile;
  $('cfgHelpBtn').onclick = openHelp;
  $('cfgLayoutSel').onchange = () => layoutOp(() => { editIdx = +$('cfgLayoutSel').value; });
  $('cfgLayoutWhen').oninput = updateLayoutInfo;
  $('cfgLayoutAdd').onclick = () => layoutOp(() => {
    const copy = clone(draft.layouts[editIdx]);
    copy.name = uniqueLayoutName(`${copy.name} copy`);
    copy.when = '';
    draft.layouts.splice(editIdx + 1, 0, copy);
    editIdx++;
  });
  $('cfgLayoutDel').onclick = () => layoutOp(() => {
    if (draft.layouts.length <= 1) return;
    draft.layouts.splice(editIdx, 1);
    editIdx = Math.min(editIdx, draft.layouts.length - 1);
  });
  const moveLayout = (d) => layoutOp(() => {
    const j = editIdx + d;
    if (j < 0 || j >= draft.layouts.length) return;
    [draft.layouts[editIdx], draft.layouts[j]] = [draft.layouts[j], draft.layouts[editIdx]];
    editIdx = j;
  });
  $('cfgLayoutUp').onclick = () => moveLayout(-1);
  $('cfgLayoutDown').onclick = () => moveLayout(1);
  $('cfgPresetAdd').onclick = () => {
    collectPresets();
    draft.layouts[editIdx].presets.push({ label: '', kind: 'station', id: '', when: '', entries: [] });
    renderPresetRows();
    const items = $('cfgPresets').querySelectorAll('.presetItem');
    const last = items[items.length - 1];
    if (last) { last.scrollIntoView({ block: 'nearest' }); last.querySelector('[data-f=label]').focus(); }
  };
  $('cfgCopyLog').onclick = () => {
    const txt = logLines.join('\n');
    if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => setStatus('Log copied', false, 2000), () => {});
  };

  document.addEventListener('keydown', (e) => {
    if (!$('cfg').hidden) { if (e.key === 'Escape') closeCfg(); return; }
    if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
    if (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f')) {
      e.preventDefault();
      if (S.openFolder === SEARCH) focusSearch(); else openSearch();
      return;
    }
    // Search list open but focus still here (typed right after "/"): forward the text to the list.
    if (S.openFolder === SEARCH && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key.length === 1 || e.key === 'Backspace')) {
      e.preventDefault();
      S.searchQ = e.key === 'Backspace' ? S.searchQ.slice(0, -1) : S.searchQ + e.key;
      S.searchSet++;
      syncFolder();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPrimary(); return; }
    if (e.key === 'Escape') {
      if (S.openFolder != null) closeFolder(); else onSecondary();
      return;
    }
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= 9) {
      const used = visiblePresets();
      if (used[n - 1]) onPresetClick(used[n - 1].i, e.shiftKey);
    }
  });

  // Folder window <-> main window
  if (appWin && EventApi) {
    EventApi.listen('folder:click', (ev) => onEntryClick(ev.payload && ev.payload.idx, !!(ev.payload && ev.payload.prio)));
    EventApi.listen('folder:close', () => closeFolder());
    EventApi.listen('folder:search', (ev) => onSearchInput(ev.payload && ev.payload.q));
    EventApi.listen('folder:ready', () => syncFolder());
    if (appWin.onMoved) appWin.onMoved(() => { placeFolder(); scheduleGeomSave(); });
    if (appWin.onResized) appWin.onResized(() => { placeFolder(); scheduleGeomSave(); });
  }

  // block the WebView context menu everywhere except text inputs
  document.addEventListener('contextmenu', (e) => {
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  });

  (async () => {
    await loadConfig();
    if (cfgFile.error) setStatus(cfgFile.error, true, 15000);
    applyOnTop();
    render();
    connect();
  })();
})();
