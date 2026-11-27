'use strict';
// Tauri "folder" window: a dumb view. The main window owns all state and the vacs connection;
// it pushes "folder:state" and receives "folder:click" / "folder:close".
(() => {
  const T = window.__TAURI__;
  if (!T || !T.event) return;
  const root = document.getElementById('fwrap');
  let last = null;

  const click = (idx, prio) => T.event.emit('folder:click', { idx, prio: !!prio });
  const close = () => T.event.emit('folder:close');

  T.event.listen('folder:state', (ev) => {
    last = ev.payload;
    window.FolderView.render(root, last, click, close);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { close(); return; }
    const n = parseInt(e.key, 10);
    if (!last || !(n >= 1 && n <= 9)) return;
    const rows = last.entries.map((x, i) => (x.sep ? -1 : i)).filter((i) => i >= 0);
    if (rows[n - 1] != null) click(rows[n - 1], e.shiftKey);
  });
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  T.event.emit('folder:ready');
})();
