'use strict';
// Folder list renderer shared by the main window (browser fallback panel) and the Tauri "folder" window.
// payload: { title, rowHeight, entries: [{ label, sub, cls } | { sep: true, label }],
//            search?: { q, set, focus } }   (search list: a text field above the rows; q is applied
//            when set changes, the field is focused when focus changes)
// onClick(idx, prio) gets the index into payload.entries; onSearch(text) is called while typing.
// The header and the search field are kept between renders, so typing and focus are not interrupted.
window.FolderView = {
  render(root, payload, onClick, onClose, onSearch) {
    const search = payload.search || null;
    let head = root.querySelector(':scope > .fhead');
    let input = root.querySelector(':scope > .fsearch');
    let list = root.querySelector(':scope > .flist');
    if (!head || !list || !!input !== !!search) {
      root.textContent = '';
      head = document.createElement('div');
      head.className = 'fhead';
      const title = document.createElement('span');
      const x = document.createElement('button');
      x.className = 'icon';
      x.textContent = '✕';
      x.title = 'Close list (Esc)';
      head.append(title, x);
      list = document.createElement('div');
      list.className = 'flist';
      input = null;
      if (search) {
        input = document.createElement('input');
        input.className = 'fsearch';
        input.spellcheck = false;
        input.autocomplete = 'off';
        input.placeholder = 'station / name…';
      }
      root.append(...[head, input, list].filter(Boolean));
    }
    head.firstChild.textContent = payload.title;
    head.lastChild.onclick = () => { if (onClose) onClose(); };

    const firstRow = () => payload.entries.findIndex((e) => !e.sep);
    if (input) {
      // The main window sets the text on open and while forwarding keys typed before this list had focus.
      if (root.dataset.set !== String(search.set)) {
        root.dataset.set = String(search.set);
        input.value = search.q || '';
      }
      input.oninput = () => { if (onSearch) onSearch(input.value); };
      input.onkeydown = (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Escape') { ev.preventDefault(); if (onClose) onClose(); return; }
        if (ev.key === 'Enter') {
          ev.preventDefault();
          const i = firstRow();
          if (i >= 0) onClick(i, ev.shiftKey);
          return;
        }
        if (ev.key === 'ArrowDown') {
          const b = list.querySelector('button');
          if (b) { ev.preventDefault(); b.focus(); }
        }
      };
      if (search.focus && root.dataset.focus !== String(search.focus)) {
        root.dataset.focus = String(search.focus);
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }

    const scroll = list.scrollTop;
    list.textContent = '';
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
      b.title = search
        ? `${n === 1 ? '[Enter] ' : ''}click: call / answer / end · right-click: PRIO call`
        : `${n <= 9 ? `[${n}] ` : ''}click: call / answer / end · right-click: PRIO call`;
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
    if (search && !n) {
      const m = document.createElement('div');
      m.className = 'fempty';
      m.textContent = search.q ? 'no online station matches' : 'no other station online';
      list.appendChild(m);
    }
    list.scrollTop = scroll;
  },
};
