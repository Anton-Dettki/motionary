{
  const { UNITS, LESSONS, byId, makeTask, cost } = window.Trainer;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const GOAL = 5, ROUND = 10;

  // ---- saved progress ----
  let store = { done: {}, last: 'hjkl', layout: (navigator.language || '').startsWith('de') ? 'de' : 'us', sandbox: '' };
  try { store = { ...store, ...JSON.parse(localStorage.getItem('motionary') || '{}') }; } catch { /* storage is off: progress lasts for this visit */ }
  const save = () => { try { localStorage.setItem('motionary', JSON.stringify(store)); } catch { /* same */ } };

  // ---- key names ----
  const NAMES = { '<Esc>': 'Esc', '<CR>': 'Enter', '<BS>': 'Back', ' ': 'Space' };
  const tokenName = (t) => NAMES[t] || (t.startsWith('<C-') ? 'Ctrl ' + t[3] : t);
  // Typed text is shown as text, commands as keycaps.
  const showKeys = (s) => {
    const m = s.match(/^((?:\d*(?:ciw|ci.|ct.|cw|cc|C|[iaIAoO])|vec|\/))(.{2,}?)(<Esc>|<CR>)(.*)$/s);
    if (m && !/^[a-z]?i[wp("[{]$/.test(s)) return caps(m[1]) + ` <code>${esc(m[2])}</code> ` + caps(m[3] + m[4]);
    return caps(s);
  };
  const caps = (s) => Vim.parse(s).map((t) => t.startsWith('<C-') ? `<kbd>Ctrl</kbd><kbd>${t[3]}</kbd>` : `<kbd>${esc(tokenName(t))}</kbd>`).join('');

  // ---- editor state ----
  let v = null, task = null, keys = 0, solved = false, hinted = false, round = null, timer = 0;
  const editor = $('editor');

  // First and last differing line, and the differing characters when just one line changed.
  function diff(a, b) {
    let p = 0, q = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p++;
    while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
    const A = a.length - q, B = b.length - q;
    if (A - p === 1 && B - p === 1) {
      const x = a[p], y = b[p];
      let i = 0, j = 0;
      while (i < x.length && i < y.length && x[i] === y[i]) i++;
      while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
      return { del: (r, c) => r === p && c >= i && c < x.length - j, add: (r, c) => r === p && c >= i && c < y.length - j };
    }
    return { del: (r) => r >= p && r < A, add: (r) => r >= p && r < B };
  }

  // Draws lines, joining neighbouring characters that share the same marks.
  function paint(el, lines, from, to, marks, cursor, rel) {
    let html = '';
    for (let r = from; r < to; r++) {
      const s = lines[r];
      let row = '', run = '', cls = null;
      const flush = () => { if (run) row += cls ? `<b class="${cls}">${esc(run)}</b>` : esc(run); run = ''; };
      for (let c = 0; c < s.length + 1; c++) {
        const m = marks(r, c);
        if (c === s.length && !/cur|target|sel/.test(m) && !(m && !s.length)) break;
        if (m !== cls || /cur/.test(m)) { flush(); cls = m; }
        run += s[c] ?? ' ';
      }
      flush();
      const n = rel && cursor && r !== cursor.r ? Math.abs(r - cursor.r) : r + 1;
      html += `<div class="row${cursor && cursor.r === r ? ' here' : ''}"><i>${n}</i><span>${row || ' '}</span></div>`;
    }
    el.innerHTML = html;
  }

  function draw() {
    if (!v) return;
    const edit = task && task.kind === 'edit', d = edit ? diff(v.lines, task.goal) : null;
    const busy = v.mode !== 'normal';
    const sel = v.anchor ? v.selection() : null;
    const src = v.cmdline ? v.cmdline.text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') : v.search && v.search.src;
    const hits = new Set(v.matches(src).flatMap((m) => Array.from({ length: m.n }, (_, i) => `${m.r},${m.c + i}`)));
    const inSel = (r, c) => sel && (sel.type === 'l' ? r >= sel.s.r && r <= sel.e.r : (r > sel.s.r || (r === sel.s.r && c >= sel.s.c)) && (r < sel.e.r || (r === sel.e.r && c < sel.e.c)));
    const showTarget = task && !solved && (!edit || v.lines === task.lines);
    const marks = (r, c) => {
      const out = [];
      if (inSel(r, c)) out.push('sel');
      else if (hits.has(`${r},${c}`)) out.push('hit');
      else if (d && !busy && !solved && d.del(r, c)) out.push('del');
      if (showTarget && r === task.target.r && c === task.target.c) out.push('target');
      if (r === v.r && c === v.c) out.push('cur');
      return out.join(' ');
    };
    paint(editor, v.lines, v.top, Math.min(v.lines.length, v.top + v.height), marks, v, task ? task.rel : false);
    if (v.lines.length > v.height) editor.insertAdjacentHTML('beforeend', `<div class="row eof"><i></i><span>${v.top + v.height < v.lines.length ? `${v.lines.length - v.top - v.height} more lines below` : 'end of file'}</span></div>`);
    if (edit) paint($('goal'), task.goal, 0, task.goal.length, (r, c) => (d.add(r, c) ? 'add' : ''), null);
    editor.classList.toggle('insert', v.mode === 'insert');
    const off = task && !solved && task.kind === 'move' && (task.target.r < v.top || task.target.r >= v.top + v.height);
    $('mode').textContent = v.cmdline ? 'SEARCH' : { normal: 'NORMAL', insert: 'INSERT', visual: 'VISUAL', vline: 'VISUAL LINE' }[v.mode];
    $('cmd').textContent = v.cmdline ? v.cmdline.kind + v.cmdline.text : v.pending ? Vim.parse(v.pending).map(tokenName).join('') : off ? `The mark is on line ${task.target.r + 1}` : '';
    $('count').textContent = task ? `${keys} ${keys === 1 ? 'key' : 'keys'}` : '';
    const cur = editor.querySelector('.cur');
    if (cur) {
      const x = cur.offsetLeft - editor.offsetLeft;
      if (x < editor.scrollLeft + 60 || x > editor.scrollLeft + editor.clientWidth - 40) editor.scrollLeft = x > editor.clientWidth - 40 ? x - editor.clientWidth / 2 : 0;
    }
  }

  // ---- exercises ----
  function load(t) {
    clearTimeout(timer);
    task = t;
    v = new Vim({ lines: t.lines, ...t.start, height: t.height });
    keys = 0;
    solved = hinted = false;
    $('stage').hidden = $('deck').hidden = false;
    $('goalbox').hidden = t.kind !== 'edit';
    $('panes').classList.toggle('two', t.kind === 'edit');
    $('hint').hidden = $('restart').hidden = $('skip').hidden = false;
    const note = round ? `Exercise ${round.i + 1} of ${ROUND}, from “${byId[t.lesson].title}”` : progressNote(t.lesson);
    $('say').innerHTML = `${esc(t.say)}<small>${esc(note)}</small>`;
    $('result').innerHTML = '';
    light(byId[t.lesson]);
    draw();
  }
  const progressNote = (id) => {
    const n = (store.done[id] || { n: 0 }).n;
    return n >= GOAL ? `Lesson done, ${n} solved. Keep going as long as you like.` : `${n} of ${GOAL} solved in this lesson`;
  };
  function next() {
    if (round) {
      if (++round.i >= ROUND) return finishRound();
      return load(makeTask(roundLesson()));
    }
    load(makeTask(store.last));
  }
  function solve() {
    solved = true;
    const id = task.lesson, rec = store.done[id] || { n: 0, keys: 0, par: 0 };
    const before = rec.n;
    store.done[id] = { n: rec.n + (hinted ? 0 : 1), keys: rec.keys + (hinted ? 0 : keys), par: rec.par + (hinted ? 0 : Math.min(task.par, keys)) };
    save();
    renderList();
    if (round) { round.keys += keys; round.par += Math.min(task.par, keys); round.hints += hinted ? 1 : 0; }
    const finished = !round && before < GOAL && store.done[id].n >= GOAL;
    const following = LESSONS[LESSONS.indexOf(byId[id]) + 1];
    const best = `<span>${task.sol.map(showKeys).join(' ')}</span>`;
    const short = keys <= task.par;
    $('result').innerHTML = `<strong>${hinted ? 'Solved with help' : short ? 'Shortest way found' : `Solved in ${keys} keys`}</strong>` +
      (short ? '' : `<span>${task.par} would do:</span>${best}`) +
      (finished && following ? `<button type="button" class="main" data-go="${following.id}">Next lesson: ${esc(following.title)}</button>` : '') +
      `<button type="button" ${finished ? '' : 'class="main"'} data-next>${finished ? 'More of these' : 'Next (Enter)'}</button>`;
    if (!round && !finished) $('say').querySelector('small').textContent = progressNote(id);
    if (short && !finished) timer = setTimeout(next, 900);
  }
  function press(k) {
    if (!v) return;
    if (solved) { if (k === '<CR>' && !$('result').querySelector('[data-go]')) next(); return; }
    if (task && v.mode === 'normal' && /^<(Up|Down|Left|Right)>$/.test(k)) {
      $('result').innerHTML = `<span>No arrows here: ${caps('h')} left, ${caps('j')} down, ${caps('k')} up, ${caps('l')} right.</span>`;
      return;
    }
    keys++;
    v.feed([k]);
    if (task) {
      const calm = v.mode === 'normal' && !v.pending && !v.cmdline;
      const ok = task.kind === 'move' ? calm && v.lines === task.lines && v.r === task.target.r && v.c === task.target.c : calm && v.text === task.goal.join('\n');
      if (ok) solve();
      else if (calm && task.kind === 'move' && v.lines !== task.lines && v.text !== task.lines.join('\n')) $('result').innerHTML = `<span>That changed the text. Press ${caps('u')} to undo.</span>`;
      else if (!hinted) $('result').innerHTML = '';
    } else { store.sandbox = v.text; save(); }
    draw();
  }

  // ---- keyboard input ----
  const DEAD = (e) => (e.altKey && e.code === 'KeyN' ? '~' : e.code === 'Backquote' || e.code === 'IntlBackslash' ? (e.shiftKey ? '~' : '^') : e.code === 'Digit6' ? '^' : e.code === 'Equal' && e.shiftKey ? '`' : e.code === 'Quote' ? (e.shiftKey ? '"' : "'") : null);
  function token(e) {
    if (e.metaKey || e.isComposing) return null;
    const named = { Escape: '<Esc>', Enter: '<CR>', Backspace: '<BS>', Delete: '<Del>', ArrowUp: '<Up>', ArrowDown: '<Down>', ArrowLeft: '<Left>', ArrowRight: '<Right>' }[e.key];
    if (named) return named;
    if (e.key === 'Tab') return v && v.mode === 'insert' && !e.shiftKey ? '<Tab>' : null;
    if (e.key === 'Dead') return DEAD(e);
    if (e.ctrlKey && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === '[' || k === 'c') return '<Esc>';
      return 'dufbr'.includes(k) ? `<C-${k}>` : null;
    }
    return e.key.length === 1 ? e.key : null;
  }
  editor.addEventListener('keydown', (e) => {
    const k = token(e);
    if (!k) return;
    e.preventDefault();
    flash(k);
    press(k);
  });
  const focusEditor = () => editor.focus({ preventScroll: true });
  editor.addEventListener('focus', () => editor.classList.add('on'));
  editor.addEventListener('blur', () => editor.classList.remove('on'));
  // Typing anywhere on the page goes to the editor unless a control has focus.
  document.addEventListener('keydown', (e) => {
    if ($('stage').hidden || document.activeElement !== document.body || e.ctrlKey || e.metaKey || e.key === 'Tab') return;
    const k = token(e);
    if (k) { e.preventDefault(); focusEditor(); flash(k); press(k); }
  });

  // ---- on-screen keyboard ----
  const BOARDS = {
    us: { rows: ['`1234567890-=', 'qwertyuiop[]\\', "asdfghjkl;'", 'zxcvbnm,./'], shift: ['~!@#$%^&*()_+', 'QWERTYUIOP{}|', 'ASDFGHJKL:"', 'ZXCVBNM<>?'], alt: {} },
    de: { rows: ['^1234567890ß´', 'qwertzuiopü+', 'asdfghjklöä#', '<yxcvbnm,.-'], shift: ['°!"§$%&/()=?`', 'QWERTZUIOPÜ*', "ASDFGHJKLÖÄ'", '>YXCVBNM;:_'], alt: { 5: '[', 6: ']', 7: '|', 8: '{', 9: '}', n: '~', l: '@' } },
  };
  let held = null, lit = new Set();
  const cap = (id, label, w, extra = '') => `<button type="button" class="cap${extra}" tabindex="-1" data-k="${esc(id)}" style="--w:${w}">${label}</button>`;
  function light(l) {
    const all = l ? l.keys.map((k) => k[0]).join('') : '';
    lit = new Set(Vim.parse(all));
    $('decktext').textContent = l ? 'The dark keys belong to this lesson. You can also click or tap them.' : 'Click or tap keys to type in the editor.';
    drawBoard();
  }
  function drawBoard() {
    const b = BOARDS[store.layout], use = { shift: false, alt: false };
    const rows = b.rows.map((row, i) => {
      const cells = [...row].map((ch, j) => {
        const up = b.shift[i][j], third = b.alt[ch];
        const letter = /[a-zöäü]/.test(ch);
        const isUp = lit.has(up) && up !== ch, isAlt = third && lit.has(third), isBase = lit.has(ch) || lit.has(`<C-${ch}>`);
        if (isUp) use.shift = true;
        if (isAlt) use.alt = true;
        const main = held === 'shift' ? up : held === 'alt' && third ? third : isBase ? ch : isAlt ? third : isUp ? up : ch;
        const corner = !held && (isBase && isUp) ? up : !held && !letter && main === ch ? up : '';
        return cap(ch, esc(main) + (corner ? `<small>${esc(corner)}</small>` : ''), 1, isUp || isAlt || isBase ? ' lit' : '');
      });
      return { cells, i };
    });
    const ctrl = [...lit].some((t) => t.startsWith('<C-'));
    const on = (x) => (x ? ' lit' : '');
    const html = rows.map(({ cells, i }) => {
      let s = '';
      if (i === 0) s = cap('<Esc>', 'Esc', 1.4, on(lit.has('<Esc>'))) + cells.join('') + cap('<BS>', 'Back', 1.6);
      if (i === 1) s = cap('<Tab>', 'Tab', 1.8) + cells.join('');
      if (i === 2) s = cap('ctrl', 'Ctrl', 1.9, on(ctrl)) + cells.join('') + cap('<CR>', 'Enter', 2, on(lit.has('/')));
      if (i === 3) s = cap('shift', 'Shift', 2.2, on(use.shift)) + cells.join('') + cap('shift', 'Shift', 2.2, on(use.shift));
      return `<div class="keyrow">${s}</div>`;
    }).join('');
    $('board').innerHTML = html + `<div class="keyrow">${cap('alt', 'Option', 2.4, on(use.alt))}${cap(' ', 'Space', 7)}${cap('alt', 'Option', 2.4, on(use.alt))}</div>`;
    if (held) $('board').querySelectorAll(`[data-k="${held}"]`).forEach((x) => x.setAttribute('aria-pressed', 'true'));
  }
  function flash(k) {
    const b = BOARDS[store.layout];
    let id = k.startsWith('<C-') ? k[3] : k;
    b.shift.forEach((row, i) => { const j = [...row].indexOf(k); if (j >= 0) id = [...b.rows[i]][j]; });
    for (const x in b.alt) if (b.alt[x] === k) id = x;
    const el = [...$('board').querySelectorAll('.cap')].find((x) => x.dataset.k === id);
    if (el) { el.classList.add('down'); setTimeout(() => el.classList.remove('down'), 110); }
  }
  $('board').addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.cap');
    if (!el) return;
    e.preventDefault();
    const id = el.dataset.k;
    if (['shift', 'ctrl', 'alt'].includes(id)) { held = held === id ? null : id; return drawBoard(); }
    let k = id;
    if (id.length === 1 && held) {
      const b = BOARDS[store.layout], i = b.rows.findIndex((r) => r.includes(id));
      if (held === 'shift' && i >= 0) k = [...b.shift[i]][[...b.rows[i]].indexOf(id)];
      if (held === 'alt') k = b.alt[id] || id;
      if (held === 'ctrl') k = 'dufbr'.includes(id) ? `<C-${id}>` : null;
      held = null;
      drawBoard();
    }
    if ($('stage').hidden || !k) return;
    focusEditor();
    flash(k);
    press(k);
  });
  $('layout').value = store.layout;
  $('layout').addEventListener('change', (e) => { store.layout = e.target.value; save(); drawBoard(); });

  // ---- buttons ----
  $('hint').addEventListener('click', () => {
    if (!solved) { hinted = true; $('result').innerHTML = `<span>From the start of this exercise:</span><span>${task.sol.map(showKeys).join(' ')}</span>`; }
    focusEditor();
  });
  $('restart').addEventListener('click', () => { const h = hinted; load(task); hinted = h; focusEditor(); });
  $('skip').addEventListener('click', () => { if (round) load(makeTask(roundLesson())); else next(); focusEditor(); });
  $('result').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.go) location.hash = 'learn-' + b.dataset.go;
    else { next(); focusEditor(); }
  });

  // ---- views ----
  const keyList = (l) => `<ul class="keys">${l.keys.map(([k, t]) => `<li><span>${caps(k)}</span><span>${esc(t)}</span></li>`).join('')}</ul>`;
  function renderList() {
    const at = store.last, wide = matchMedia('(min-width:1080px)').matches;
    const open = wide || $('list').querySelector('details')?.open;
    const done = LESSONS.filter((l) => (store.done[l.id] || { n: 0 }).n >= GOAL).length;
    $('list').innerHTML = `<details${open ? ' open' : ''}><summary>${done} of ${LESSONS.length} lessons done</summary>` + UNITS.map((u) => `<h2>${esc(u.name)}</h2>` + u.lessons.map((l) => {
      const n = (store.done[l.id] || { n: 0 }).n;
      return `<a href="#learn-${l.id}"${l.id === at ? ' aria-current="page"' : ''}>${esc(l.title)}<span>${n >= GOAL ? 'done' : n ? `${n}/${GOAL}` : ''}</span></a>`;
    }).join('')).join('') + '</details>';
  }
  function hideStage() { $('stage').hidden = $('deck').hidden = true; v = task = null; clearTimeout(timer); light(null); }

  function showLesson(id) {
    const l = byId[id];
    store.last = id;
    save();
    $('intro').innerHTML = `<div class="lesson"><h1>${esc(l.title)}</h1><div>${l.text.map((t) => `<p>${t}</p>`).join('')}</div>${keyList(l)}</div>`;
    renderList();
    load(makeTask(id));
  }

  let picked = null;
  function roundLesson() {
    // Lessons where more keys than needed were used come up more often.
    const w = round.pool.map((l) => { const d = store.done[l.id]; return d && d.keys ? 1 + 3 * (1 - d.par / d.keys) : 1.5; });
    let x = Math.random() * w.reduce((a, b) => a + b, 0);
    return round.pool[Math.max(0, w.findIndex((n) => (x -= n) <= 0))].id;
  }
  function showPractice() {
    hideStage();
    if (!picked) {
      picked = new Set(UNITS.filter((u) => u.lessons.some((l) => store.done[l.id])).map((u) => u.name));
      if (!picked.size) picked.add(UNITS[0].name).add(UNITS[1].name);
    }
    $('intro').innerHTML = `<h1>Practice round</h1><p>${ROUND} mixed exercises against the clock. Lessons where you use more keys than needed come up more often.</p>
      <fieldset class="chips"><legend>Take exercises from</legend>${UNITS.map((u, i) => `<label><input type="checkbox" id="unit${i}" value="${esc(u.name)}"${picked.has(u.name) ? ' checked' : ''}>${esc(u.name)}</label>`).join('')}</fieldset>
      <button type="button" class="main" id="go">Start round</button>`;
    $('intro').querySelectorAll('input').forEach((x) => x.addEventListener('change', () => { x.checked ? picked.add(x.value) : picked.delete(x.value); $('go').disabled = !picked.size; }));
    $('go').addEventListener('click', startRound);
  }
  function startRound() {
    round = { i: 0, keys: 0, par: 0, hints: 0, t: Date.now(), pool: UNITS.filter((u) => picked.has(u.name)).flatMap((u) => u.lessons) };
    $('intro').innerHTML = '<h1>Practice round</h1>';
    load(makeTask(roundLesson()));
    focusEditor();
  }
  function finishRound() {
    const s = Math.round((Date.now() - round.t) / 1000), r = round;
    round = null;
    hideStage();
    $('intro').innerHTML = `<h1>Round finished</h1><dl class="score">
      <div><dt>time</dt><dd>${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}</dd></div>
      <div><dt>keys you pressed</dt><dd>${r.keys}</dd></div>
      <div><dt>keys needed</dt><dd>${r.par}</dd></div>
      ${r.hints ? `<div><dt>solved with help</dt><dd>${r.hints}</dd></div>` : ''}</dl>
      <button type="button" class="main" id="go">Another round</button> <button type="button" id="back">Choose topics</button>`;
    $('go').addEventListener('click', startRound);
    $('back').addEventListener('click', showPractice);
    $('go').focus();
  }

  function showKeysPage() {
    hideStage();
    $('intro').innerHTML = `<h1>Key list</h1><p>Everything from the lessons in one place.</p><input id="filter" type="search" placeholder="Search, e.g. delete" aria-label="Search the key list">`;
    const fill = (q) => {
      const html = LESSONS.map((l) => [l, l.keys.filter(([k, t]) => (k + ' ' + t + ' ' + l.title).toLowerCase().includes(q))]).filter((x) => x[1].length)
        .map(([l, ks]) => `<section><h2><a href="#learn-${l.id}">${esc(l.title)}</a></h2><ul>${ks.map(([k, t]) => `<li><span>${esc(t)}</span><span>${caps(k)}</span></li>`).join('')}</ul></section>`).join('');
      $('extra').innerHTML = html ? `<div class="sheet">${html}</div>` : '<p>Nothing matches. Try a shorter word.</p>';
    };
    $('filter').addEventListener('input', (e) => fill(e.target.value.trim().toLowerCase()));
    fill('');
  }

  function showSandbox() {
    hideStage();
    $('intro').innerHTML = '<h1>Sandbox</h1><p>No task, no counting. Try anything from the lessons, or paste your own text below.</p>';
    const start = (t) => { v = new Vim({ lines: t.replace(/\t/g, '  ').split(/\r?\n/), height: 18 }); draw(); };
    $('stage').hidden = $('deck').hidden = false;
    $('goalbox').hidden = true;
    $('panes').classList.remove('two');
    $('hint').hidden = $('restart').hidden = $('skip').hidden = true;
    $('say').textContent = '';
    $('result').innerHTML = '';
    $('extra').innerHTML = `<h2>Use your own text</h2><textarea id="own" aria-label="Your own text" spellcheck="false"></textarea><p><button type="button" class="main" id="use">Load into the editor</button></p>`;
    $('use').addEventListener('click', () => { const t = $('own').value; if (t) { store.sandbox = t; save(); start(t); focusEditor(); } });
    start(store.sandbox || window.Trainer.TEXTS[0].join('\n'));
  }

  function route() {
    const h = location.hash.slice(1), view = h.split('-')[0] || 'learn', id = h.slice(6);
    round = null;
    $('extra').innerHTML = '';
    const learn = !['practice', 'keys', 'sandbox'].includes(view);
    $('list').hidden = !learn;
    document.querySelector('main').classList.toggle('wide', learn);
    document.querySelectorAll('nav a').forEach((a) => { if (a.hash === '#' + (learn ? 'learn' : view)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    if (view === 'practice') showPractice();
    else if (view === 'keys') showKeysPage();
    else if (view === 'sandbox') showSandbox();
    else showLesson(byId[id] ? id : byId[store.last] ? store.last : 'hjkl');
    if (!$('stage').hidden) focusEditor();
  }
  addEventListener('hashchange', () => { route(); scrollTo(0, 0); });
  matchMedia('(min-width:1080px)').addEventListener('change', renderList);
  route();
}
