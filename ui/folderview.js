'use strict';
// Folder list renderer shared by the main window (browser fallback panel) and the Tauri "folder" window.
// payload: { title, rowHeight, entries: [{ label, sub, cls } | { sep: true, label }] }
// onClick(idx, prio) gets the index into payload.entries.
window.FolderView = {
  render(root, payload, onClick, onClose) {
    const oldList = root.querySelector('.flist');
    const scroll = oldList ? oldList.scrollTop : 0;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'fhead';
    const title = document.createElement('span');
    title.textContent = payload.title;
    const x = document.createElement('button');
    x.className = 'icon';
    x.textContent = '✕';
    x.title = 'Close list (Esc)';
    x.onclick = () => { if (onClose) onClose(); };
    head.append(title, x);

    const list = document.createElement('div');
    list.className = 'flist';
    let n = 0; // number of station rows so far (digit shortcuts skip separators)
    payload.entries.forEach((e, idx) => {
      if (e.sep) {
        // "---" -> thin line, "--- text ---" -> line with text in the middle
        const s = document.createElement('div');
        s.className = 'fsep' + (e.label ? ' text' : '');
        if (e.label) {
          const t = document.createElement('span');
          t.textContent = e.label;
          s.appendChild(t);
        }
        list.appendChild(s);
        return;
      }
      n++;
      const b = document.createElement('button');
      b.className = 'preset frow ' + (e.cls || '');
      b.style.height = payload.rowHeight + 'px';
      b.title = `${n <= 9 ? `[${n}] ` : ''}click: call / answer / end · right-click: PRIO call`;
      const l = document.createElement('span');
      l.className = 'lbl';
      l.textContent = e.label;
      const s = document.createElement('span');
      s.className = 'sub';
      s.textContent = e.sub || '';
      b.append(l, s);
      b.onclick = () => onClick(idx, false);
      b.oncontextmenu = (ev) => { ev.preventDefault(); onClick(idx, true); };
      list.appendChild(b);
    });

    root.append(head, list);
    list.scrollTop = scroll;
  },
};
