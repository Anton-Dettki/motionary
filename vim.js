// A small Vim engine. Keys go in through feed(); state is lines, r, c, mode, anchor, top.
// Commands are generators, so "wait for the next key" is just `yield* this.key()`.
(function (root) {
  const SHIFT = '  ';
  const PAIRS = { '(': '()', ')': '()', b: '()', '{': '{}', '}': '{}', B: '{}', '[': '[]', ']': '[]', '<': '<>', '>': '<>' };

  // Character class: 0 blank or end of line, 1 punctuation, 2 word. WORD motions only know blank or not.
  function cls(ch, big) {
    if (!ch || ch === ' ' || ch === '\t') return 0;
    if (big) return 1;
    const n = ch.charCodeAt(0);
    return (n > 47 && n < 58) || (n > 64 && n < 91) || (n > 96 && n < 123) || n === 95 || n > 191 ? 2 : 1;
  }
  const indentOf = (s) => s.match(/^\s*/)[0];
  const before = (a, b) => a.r < b.r || (a.r === b.r && a.c < b.c);
  const swapCase = (s) => [...s].map((x) => (x === x.toLowerCase() ? x.toUpperCase() : x.toLowerCase())).join('');
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

  class Vim {
    constructor({ lines, r = 0, c = 0, top = 0, height = 16 }) {
      Object.assign(this, { lines, r, c, top, height, want: c, mode: 'normal', anchor: null });
      this.reg = { type: 'c', text: [''] };
      this.undo = [];
      this.redo = [];
      this.replay = [];
      this.last = null;
      this.find = null;
      this.search = null;
      this.cmdline = null;
      this.pending = '';
      this.gen = this.main();
      this.gen.next();
      this.scroll();
    }

    // "dw<Esc>" -> ['d','w','<Esc>']
    static parse(s) {
      return s.match(/<(?:Esc|CR|BS|Del|Tab|Up|Down|Left|Right|C-[a-z])>|[\s\S]/g) || [];
    }
    feed(keys) {
      for (const k of Array.isArray(keys) ? keys : Vim.parse(keys)) this.gen.next(k);
      this.scroll();
      return this;
    }
    get text() { return this.lines.join('\n'); }
    len(r = this.r) { return this.lines[r].length; }
    get last_() { return this.lines.length - 1; }

    scroll() {
      const h = this.height, max = Math.max(0, this.lines.length - h);
      if (this.r < this.top) this.top = this.top - this.r > h / 2 ? this.r - (h >> 1) : this.r;
      else if (this.r >= this.top + h) this.top = this.r - this.top - h > h / 2 ? this.r - (h >> 1) : this.r - h + 1;
      this.top = Math.max(0, Math.min(this.top, max));
    }

    // ---- main loop ----
    *key() {
      const k = this.replay.length ? this.replay.shift() : yield;
      this.rec.push(k);
      if (this.mode !== 'insert') this.pending += k;
      return k;
    }
    *main() {
      for (;;) {
        this.rec = [];
        this.pending = '';
        this.mode = 'normal';
        this.anchor = null;
        const snap = { lines: this.lines, r: this.r, c: this.c };
        this.history = false;
        yield* this.command();
        this.clamp();
        if (!this.history && this.lines !== snap.lines && this.text !== snap.lines.join('\n')) {
          this.undo.push(snap);
          this.redo = [];
          this.last = this.rec;
        }
      }
    }
    clamp() {
      this.r = Math.max(0, Math.min(this.r, this.last_));
      this.c = Math.max(0, Math.min(this.c, this.len() - 1));
    }
    // Reads an optional count and the key after it; folds the g prefix into one key.
    *countKey() {
      let n = 0, k = yield* this.key();
      while (/^[0-9]$/.test(k) && (k !== '0' || n)) { n = Math.min(n * 10 + +k, 9999); k = yield* this.key(); }
      if (k === 'g') k += yield* this.key();
      return [n, k];
    }
    timeTravel(from, to) {
      const s = from.pop();
      if (!s) return;
      this.history = true;
      to.push({ lines: this.lines, r: this.r, c: this.c });
      let d = 0;
      while (d < s.lines.length - 1 && s.lines[d] === this.lines[d]) d++;
      this.lines = s.lines;
      if (s.r === d) { this.r = s.r; this.c = s.c; } else { this.r = d; this.firstNonBlank(); }
      this.want = this.c;
    }

    *command() {
      const [n, k] = yield* this.countKey();
      const N = n || 1;
      const op = (o, m) => this.operate(o, m);
      if ('DCS'.includes(k) && N > 1 && this.r === this.last_) return;
      switch (k) {
        case 'd': case 'c': case 'y': case '>': case '<': case 'gu': case 'gU': case 'g~':
          return yield* this.operator(k, n);
        case 'x': case '<Del>': if (this.len()) yield* op('d', this.span(this.c, this.c + N)); return;
        case 'X': if (this.c) yield* op('d', this.span(this.c - N, this.c)); return;
        case 's': return yield* op('c', this.span(this.c, this.c + N));
        case 'D': {
          const x = this.toEnd(N);
          return yield* op('d', x.e.r > x.s.r && !this.line.slice(0, this.c).trim() ? { ...x, type: 'l' } : x);
        }
        case 'C': return yield* op('c', this.toEnd(N));
        case 'S': return yield* op('c', this.wholeLines(N));
        case 'i': return yield* this.insert(N);
        case 'a': if (this.len()) this.c++; return yield* this.insert(N);
        case 'I': this.firstNonBlank(true); return yield* this.insert(N);
        case 'A': this.c = this.len(); return yield* this.insert(N);
        case 'o': case 'O': return yield* this.open(k === 'o', N);
        case 'r': {
          const ch = yield* this.key();
          if (ch.length > 1 || this.c + N > this.len()) return;
          this.setLine(this.line.slice(0, this.c) + ch.repeat(N) + this.line.slice(this.c + N));
          this.c += N - 1;
          this.want = this.c;
          return;
        }
        case '~': {
          if (!this.len()) return;
          const e = Math.min(this.c + N, this.len());
          this.setLine(this.line.slice(0, this.c) + swapCase(this.line.slice(this.c, e)) + this.line.slice(e));
          this.c = e;
          this.clamp();
          this.want = this.c;
          return;
        }
        case 'J': return this.join(this.r, this.r + Math.max(1, N - 1));
        case 'p': case 'P': return this.paste(k === 'p', N);
        case 'u': for (let i = 0; i < N; i++) this.timeTravel(this.undo, this.redo); return;
        case '<C-r>': for (let i = 0; i < N; i++) this.timeTravel(this.redo, this.undo); return;
        case '.': if (this.last) this.replay = [...this.last]; return;
        case 'v': return yield* this.visual('visual');
        case 'V': return yield* this.visual('vline');
        case 'z': {
          const z = yield* this.key(), h = this.height;
          const t = { z: this.r - (h >> 1), t: this.r, b: this.r - h + 1 }[z];
          if (t !== undefined) this.top = Math.max(0, Math.min(t, this.lines.length - h));
          return;
        }
        default: yield* this.move(k, n);
      }
    }

    // ---- motions ----
    // Runs a motion and puts the cursor back if it fails.
    *move(k, n, op) {
      const s = { r: this.r, c: this.c, top: this.top };
      const m = yield* this.motion(k, n, op);
      if (!m) { Object.assign(this, s); return null; }
      const pastEnd = op || this.mode === 'visual' || this.mode === 'vline';
      if (!pastEnd) this.clamp();
      if (k === '$') this.want = Infinity;
      else if (!m.keepWant) this.want = this.c;
      return m;
    }
    get line() { return this.lines[this.r]; }
    cls(big) { return cls(this.lines[this.r][this.c], big); }
    // One step forward/back. The end-of-line position counts, as in Vim: 0 moved, 1 new line, 2 reached the end, -1 stuck.
    inc() {
      if (this.c < this.len()) { this.c++; return this.c < this.len() ? 0 : 2; }
      if (this.r < this.last_) { this.r++; this.c = 0; return 1; }
      return -1;
    }
    dec() {
      if (this.c > 0) { this.c--; return 0; }
      if (this.r > 0) { this.r--; this.c = this.len(); return 1; }
      return -1;
    }
    onEmpty() { return this.c === 0 && !this.len(); }
    skip(k, big, step) { while (this.cls(big) === k) if (this[step]() === -1) return false; return true; }

    wordForward(n, big, stopAtEol) {
      while (n-- > 0) {
        const k = this.cls(big), lastLine = this.r === this.last_;
        let i = this.inc();
        if (i === -1 || (i >= 1 && lastLine)) return false;
        if (i >= 1 && stopAtEol && n === 0) return true;
        if (k) while (this.cls(big) === k) { i = this.inc(); if (i === -1 || (i >= 1 && stopAtEol && n === 0)) return true; }
        while (this.cls(big) === 0) {
          if (this.onEmpty()) break;
          i = this.inc();
          if (i === -1 || (i >= 1 && lastLine)) return true;
        }
      }
      return true;
    }
    wordEnd(n, big, stop, haltOnEmpty) {
      while (n-- > 0) {
        const k = this.cls(big);
        if (this.inc() === -1) return false;
        if (k && this.cls(big) === k) { if (!this.skip(k, big, 'inc')) return false; }
        else if (!stop || !k) {
          while (!this.cls(big)) {
            if (haltOnEmpty && this.onEmpty()) return true;
            if (this.inc() === -1) return false;
          }
          if (!this.skip(this.cls(big), big, 'inc')) return false;
        }
        this.dec();
        stop = false;
      }
      return true;
    }
    wordBack(n, big) {
      outer: while (n-- > 0) {
        if (this.dec() === -1) return false;
        while (this.cls(big) === 0) { if (this.onEmpty()) continue outer; if (this.dec() === -1) return true; }
        if (!this.skip(this.cls(big), big, 'dec')) return true;
        this.inc();
      }
      return true;
    }
    wordEndBack(n, big) {
      while (n-- > 0) {
        const k = this.cls(big);
        if (this.dec() === -1) return false;
        if (k) while (this.cls(big) === k) if (this.dec() === -1) return true;
        while (this.cls(big) === 0) { if (this.onEmpty()) break; if (this.dec() === -1) return true; }
      }
      return true;
    }
    firstNonBlank(insert) {
      const s = this.line, i = indentOf(s).length;
      this.c = i === s.length && !insert ? Math.max(0, i - 1) : i;
    }
    toLine(r) { this.r = Math.max(0, Math.min(r, this.last_)); this.firstNonBlank(); return { type: 'l' }; }
    column() { this.c = Math.min(this.want, this.mode === 'visual' || this.mode === 'vline' ? this.len() : Math.max(0, this.len() - 1)); }

    findChar({ kind, ch }, n, again) {
      const s = this.line, fwd = kind === 'f' || kind === 't', till = kind === 't' || kind === 'T', d = fwd ? 1 : -1;
      let i = this.c, skipAdjacent = again && till && n === 1;
      while (n > 0) {
        i += d;
        if (i < 0 || i >= s.length) return null;
        if (s[i] === ch && !skipAdjacent) n--;
        skipAdjacent = false;
      }
      this.c = till ? i - d : i;
      return { type: 'c', incl: fwd };
    }

    *motion(k, n, op) {
      const N = n || 1, vis = this.mode === 'visual' || this.mode === 'vline';
      const c = (incl) => ({ type: 'c', incl: !!incl });
      const word = (ok, incl, from) => {
        if (!ok && !op && !vis && before(this, from)) return null;
        // Never rest on the end-of-line position; with an operator that makes the motion inclusive.
        if (!vis && this.c > 0 && this.c === this.len() && before(from, this)) { this.c--; incl = true; }
        return c(incl);
      };
      const from = { r: this.r, c: this.c };
      switch (k) {
        case 'h': case '<BS>': case '<Left>': if (!this.c && !op) return null; this.c = Math.max(0, this.c - N); return c();
        case 'l': case ' ': case '<Right>': {
          const max = op || vis ? this.len() : this.len() - 1;
          if (this.c >= max && !op) return null;
          this.c = Math.min(max, this.c + N);
          return c();
        }
        case 'j': case 'gj': case '<Down>': if (this.r === this.last_) return null; this.r = Math.min(this.last_, this.r + N); this.column(); return { type: 'l', keepWant: true };
        case 'k': case 'gk': case '<Up>': if (!this.r) return null; this.r = Math.max(0, this.r - N); this.column(); return { type: 'l', keepWant: true };
        case '+': case '<CR>': return this.r === this.last_ ? null : this.toLine(this.r + N);
        case '-': return this.r ? this.toLine(this.r - N) : null;
        case '_': return this.toLine(this.r + N - 1);
        case '0': this.c = 0; return c();
        case '^': this.firstNonBlank(); return c();
        case '$':
          if (N > 1) { if (this.r === this.last_) return null; this.r = Math.min(this.last_, this.r + N - 1); }
          this.c = vis ? this.len() : Math.max(0, this.len() - 1);
          return c(true);
        case 'w': case 'W': {
          const big = k === 'W';
          if (op === 'c' && this.cls()) return word(this.wordEnd(N, big, true), true, from);
          return word(this.wordForward(N, big, !!op), false, from);
        }
        case 'e': case 'E': return word(this.wordEnd(N, k === 'E'), true, from);
        case 'b': case 'B': return this.wordBack(N, k === 'B') ? c() : null;
        case 'ge': case 'gE': return this.wordEndBack(N, k === 'gE') ? word(true, true, from) : null;
        case 'f': case 'F': case 't': case 'T': {
          const ch = yield* this.key();
          if (ch.length > 1) return null;
          this.find = { kind: k, ch };
          return this.findChar(this.find, N);
        }
        case ';': return this.find && this.findChar(this.find, N, true);
        case ',': {
          if (!this.find) return null;
          const f = this.find.kind;
          return this.findChar({ ch: this.find.ch, kind: f === f.toLowerCase() ? f.toUpperCase() : f.toLowerCase() }, N, true);
        }
        case 'gg': return this.toLine(N - 1);
        case 'G': return this.toLine(n ? n - 1 : this.last_);
        case '}': case '{': {
          const d = k === '}' ? 1 : -1;
          let r = this.r;
          for (let i = N; i > 0; i--) {
            let seen = false, first = true;
            for (;;) {
              if (this.lines[r]) seen = true;
              if (!first && seen && !this.lines[r]) break;
              first = false;
              r += d;
              if (r < 0 || r > this.last_) { if (i > 1) return null; r -= d; break; }
            }
          }
          this.r = r;
          const atEnd = d > 0 && r === this.last_ && this.len();
          this.c = atEnd ? this.len() - 1 : 0;
          return c(atEnd);
        }
        case '%': {
          const s = this.line;
          let i = this.c;
          while (i < s.length && !'()[]{}'.includes(s[i])) i++;
          if (i >= s.length) return null;
          const pair = PAIRS[s[i]], fwd = s[i] === pair[0];
          const hit = this.matching({ r: this.r, c: i }, pair, fwd);
          if (!hit) return null;
          Object.assign(this, hit);
          return c(true);
        }
        case '/': case '?': {
          this.cmdline = { kind: k, text: '' };
          for (;;) {
            const x = yield* this.key();
            if (x === '<CR>') break;
            if (x === '<Esc>' || (x === '<BS>' && !this.cmdline.text)) { this.cmdline = null; return null; }
            if (x === '<BS>') this.cmdline.text = this.cmdline.text.slice(0, -1);
            else if (x.length === 1) this.cmdline.text += x;
          }
          const t = this.cmdline.text;
          this.cmdline = null;
          if (t) this.search = { src: escapeRe(t), fwd: k === '/' };
          else if (this.search) this.search = { ...this.search, fwd: k === '/' };
          return this.toMatch(N, false) && c();
        }
        case 'n': case 'N': return this.toMatch(N, k === 'N') && c();
        case '*': case '#': {
          const s = this.line;
          let i = this.c;
          while (i < s.length && cls(s[i]) !== 2) i++;
          const isWord = i < s.length;
          if (!isWord) { i = this.c; while (i < s.length && !cls(s[i])) i++; }
          if (i >= s.length) return null;
          const q = cls(s[i]);
          let e = i;
          while (cls(s[i - 1]) === q) i--;
          while (cls(s[e]) === q) e++;
          const src = escapeRe(s.slice(i, e));
          this.search = { src: isWord ? '(?<!\\w)' + src + '(?!\\w)' : src, fwd: k === '*' };
          this.c = i;
          return this.toMatch(N, false) && c();
        }
        case 'H': return this.toLine(Math.min(this.top + N - 1, this.bottom));
        case 'L': return this.toLine(Math.max(this.bottom - N + 1, this.top));
        case 'M': return this.toLine((this.top + this.bottom) >> 1);
        case '<C-d>': case '<C-u>': case '<C-f>': case '<C-b>': {
          const down = k === '<C-d>' || k === '<C-f>', half = k === '<C-d>' || k === '<C-u>';
          if (this.r === (down ? this.last_ : 0)) return null;
          const d = (half ? this.height >> 1 : Math.max(1, this.height - 2)) * (down ? 1 : -1);
          this.top = Math.max(0, Math.min(this.top + d, this.lines.length - this.height));
          return this.toLine(this.r + d);
        }
        default: return null;
      }
    }
    get bottom() { return Math.min(this.top + this.height - 1, this.last_); }

    // All matches of a search source, in document order.
    matches(src) {
      const out = [];
      if (!src) return out;
      const re = new RegExp(src, 'g');
      this.lines.forEach((s, r) => { for (const m of s.matchAll(re)) out.push({ r, c: m.index, n: m[0].length }); });
      return out;
    }
    toMatch(n, reverse) {
      if (!this.search) return null;
      const all = this.matches(this.search.src);
      if (!all.length) return null;
      const fwd = this.search.fwd !== reverse;
      for (; n > 0; n--) {
        const m = fwd ? all.find((x) => before(this, x)) || all[0] : all.filter((x) => before(x, this)).pop() || all[all.length - 1];
        this.r = m.r;
        this.c = m.c;
      }
      return true;
    }
    matching(p, pair, fwd) {
      let { r, c } = p, depth = 0;
      const d = fwd ? 1 : -1, [same, other] = fwd ? pair : [pair[1], pair[0]];
      for (;;) {
        const ch = this.lines[r][c];
        if (ch === same) depth++;
        else if (ch === other && --depth === 0) return { r, c };
        c += d;
        while (c < 0 || c >= this.lines[r].length) {
          r += d;
          if (r < 0 || r > this.last_) return null;
          c = fwd ? 0 : this.lines[r].length - 1;
          if (this.lines[r].length) break;
        }
      }
    }

    // ---- ranges: {type:'c'|'l', s, e}; for 'c', e is exclusive ----
    span(a, b) { return { type: 'c', s: { r: this.r, c: Math.max(0, a) }, e: { r: this.r, c: Math.min(b, this.len()) } }; }
    toEnd(n) {
      const r = Math.min(this.last_, this.r + n - 1);
      return { type: 'c', s: { r: this.r, c: this.c }, e: { r, c: this.len(r) } };
    }
    wholeLines(n) { return { type: 'l', s: { r: this.r, c: this.c }, e: { r: Math.min(this.last_, this.r + n - 1), c: 0 } }; }

    *operator(o, n) {
      const [n2, k] = yield* this.countKey();
      const N = n && n2 ? n * n2 : n || n2;
      const doubled = k === o || (o[0] === 'g' && (k === o[1]));
      if (doubled) {
        if (N > 1 && this.r === this.last_) return;
        return yield* this.operate(o, this.wholeLines(N || 1));
      }
      if (k === 'i' || k === 'a') {
        const obj = this.object(k === 'a', yield* this.key());
        if (obj) yield* this.operate(o, obj);
        return;
      }
      const from = { r: this.r, c: this.c };
      const m = yield* this.move(k, N, o);
      if (!m) return;
      let s = from, e = { r: this.r, c: this.c };
      if (before(e, s)) [s, e] = [e, s];
      this.r = from.r;
      this.c = from.c;
      if (m.type === 'l' && e.r === s.r) s = from;
      if (m.type === 'l') return yield* this.operate(o, { type: 'l', s, e });
      const range = this.adjust(o, s, e, m.incl);
      yield* this.operate(o, range);
    }
    // Vim's special cases for exclusive motions that end at the start of a later line.
    adjust(o, s, e, incl) {
      const leading = !this.lines[s.r].slice(0, s.c).trim();
      e = { ...e };
      if (!incl && e.c === 0 && e.r > s.r) {
        e.r--;
        if (leading) return { type: 'l', s, e };
        e.c = this.len(e.r);
      } else if (incl) e.c = Math.min(e.c + 1, this.len(e.r));
      if (o === 'd' && e.r > s.r && leading && !this.lines[e.r].slice(e.c).trim()) return { type: 'l', s, e };
      return { type: 'c', s, e };
    }

    object(around, k) {
      const s = this.line, r = this.r;
      const at = (a, b) => ({ type: 'c', s: { r, c: a }, e: { r, c: b } });
      if (k === 'w' || k === 'W') {
        const big = k === 'W', keep = { r, c: this.c };
        const lineStart = () => { const q = this.cls(big); while (this.c > 0 && cls(this.line[this.c - 1], big) === q) this.c--; };
        lineStart();
        let a = { r, c: this.c }, ok = true, white = false;
        if (!this.cls(big) === around) ok = this.wordEnd(1, big, true, true);
        else {
          this.wordForward(1, big, true);
          if (this.c === 0) { if (this.dec() === 1 && this.c) this.dec(); } else this.c--;
          white = around;
        }
        const b = { r: this.r, c: Math.min(this.c + 1, this.len()) };
        // No space after the word: take the space before it, unless that is the line's indent.
        if (white && this.cls(big) && a.c > 0) {
          this.r = a.r;
          this.c = a.c - 1;
          lineStart();
          if (!this.cls(big) && this.c > 0) a = { r: this.r, c: this.c };
        }
        Object.assign(this, keep);
        return ok ? { type: 'c', s: a, e: b } : null;
      }
      if (k === 'p') {
        const blank = (i) => !this.lines[i].trim();
        const run = (i, d) => { const q = blank(i); while (this.lines[i + d] !== undefined && blank(i + d) === q) i += d; return i; };
        let a = run(r, -1), b = run(r, 1);
        if (around) {
          if (b < this.last_) b = run(b + 1, 1);
          else if (blank(r)) return null;
          else if (a > 0) a = run(a - 1, -1);
        }
        return { type: 'l', s: { r: a, c: 0 }, e: { r: b, c: 0 } };
      }
      if (k === '"' || k === "'" || k === '`') {
        const q = [];
        for (let i = 0; i < s.length; i++) { if (s[i] === '\\') i++; else if (s[i] === k) q.push(i); }
        let a, b;
        const on = q.indexOf(this.c);
        if (on >= 0) { a = q[on - (on % 2)]; b = q[on - (on % 2) + 1]; }
        else {
          const prev = q.filter((i) => i < this.c);
          a = prev.length ? prev.pop() : q[0];
          b = q.find((i) => i > a);
        }
        if (a === undefined || b === undefined || b < this.c) return null;
        if (!around) return at(a + 1, b);
        let e = b + 1;
        while (s[e] === ' ') e++;
        if (e === b + 1) while (s[a - 1] === ' ') a--;
        return at(a, e);
      }
      const pair = PAIRS[k];
      if (!pair) return null;
      const here = s[this.c];
      let a;
      if (here === pair[0]) a = { r, c: this.c };
      else a = here === pair[1] ? this.matching({ r, c: this.c }, pair, false) : this.enclosing(pair) || this.nextOpen(pair);
      const b = a && this.matching(a, pair, true);
      if (!b) return null;
      if (around) return { type: 'c', s: a, e: { r: b.r, c: b.c + 1 } };
      if (b.r > a.r && a.c === this.len(a.r) - 1 && !this.lines[b.r].slice(0, b.c).trim()) {
        if (b.r === a.r + 1) return null;
        return { type: 'l', s: { r: a.r + 1, c: 0 }, e: { r: b.r - 1, c: this.len(b.r - 1) }, inner: true };
      }
      return { type: 'c', s: { r: a.r, c: a.c + 1 }, e: b };
    }
    // Outside any pair, Neovim uses the next pair ahead.
    nextOpen(pair) {
      for (let r = this.r; r <= this.last_; r++) {
        const c = this.lines[r].indexOf(pair[0], r === this.r ? this.c : 0);
        if (c >= 0) return { r, c };
      }
      return null;
    }
    enclosing(pair) {
      let depth = 0, r = this.r, c = this.c - 1;
      for (; r >= 0; r--, c = r >= 0 ? this.len(r) - 1 : 0)
        for (; c >= 0; c--) {
          const ch = this.lines[r][c];
          if (ch === pair[1]) depth++;
          else if (ch === pair[0] && depth-- === 0) return { r, c };
        }
      return null;
    }

    // ---- changes ----
    setLine(s, r = this.r) { this.lines = this.lines.map((x, i) => (i === r ? s : x)); }
    splice(r, del, ...add) { this.lines = [...this.lines.slice(0, r), ...add, ...this.lines.slice(r + del)]; if (!this.lines.length) this.lines = ['']; }
    slice(s, e) {
      if (s.r === e.r) return [this.lines[s.r].slice(s.c, e.c)];
      return [this.lines[s.r].slice(s.c), ...this.lines.slice(s.r + 1, e.r), this.lines[e.r].slice(0, e.c)];
    }
    // Replaces a character range with text pieces.
    replace(s, e, t) {
      const head = this.lines[s.r].slice(0, s.c), tail = this.lines[e.r].slice(e.c);
      const out = t.length === 1 ? [head + t[0] + tail] : [head + t[0], ...t.slice(1, -1), t[t.length - 1] + tail];
      this.splice(s.r, e.r - s.r + 1, ...out);
    }

    *operate(o, { type, s, e }) {
      const linewise = type === 'l';
      if (o === 'd' || o === 'c' || o === 'y') {
        const t = linewise ? this.lines.slice(s.r, e.r + 1) : this.slice(s, e);
        if (linewise || t.length > 1 || t[0]) this.reg = { type, text: t };
      }
      this.r = s.r;
      this.c = s.c;
      if (o === 'd') {
        if (linewise) { this.splice(s.r, e.r - s.r + 1); this.toLine(s.r); }
        else { this.replace(s, e, ['']); this.clamp(); }
      } else if (o === 'c') {
        if (linewise) {
          const ind = indentOf(this.lines[s.r]);
          this.splice(s.r, e.r - s.r + 1, ind);
          this.c = ind.length;
        } else this.replace(s, e, ['']);
        yield* this.insert(1, linewise);
      } else if (o === '>' || o === '<') {
        const f = o === '>' ? (x) => (x ? SHIFT + x : x) : (x) => x.replace(/^ {1,2}/, '');
        this.lines = this.lines.map((x, i) => (i >= s.r && i <= e.r ? f(x) : x));
        this.firstNonBlank();
      } else if (o !== 'y') {
        const f = o === 'gu' ? (x) => x.toLowerCase() : o === 'gU' ? (x) => x.toUpperCase() : swapCase;
        if (linewise) this.lines = this.lines.map((x, i) => (i >= s.r && i <= e.r ? f(x) : x));
        else this.replace(s, e, this.slice(s, e).map(f));
        if (linewise && s.r === e.r) this.c = Math.min(s.c, indentOf(this.line).length);
      }
      this.want = this.c;
    }

    join(a, b) {
      if (a >= this.last_) return;
      b = Math.min(b, this.last_);
      let s = this.lines[a], at = 0;
      for (let i = a + 1; i <= b; i++) {
        const next = this.lines[i].trimStart();
        at = s.length;
        s += (next && s && !/\s$/.test(s) && next[0] !== ')' ? ' ' : '') + next;
      }
      this.splice(a, b - a + 1, s);
      this.r = a;
      this.c = at;
      this.clamp();
      this.want = this.c;
    }

    paste(after, n) {
      const { type, text } = this.reg;
      if (type === 'l') {
        const r = this.r + (after ? 1 : 0);
        this.splice(r, 0, ...Array.from({ length: n }, () => text).flat());
        this.r = r;
        this.firstNonBlank();
      } else {
        if (!text[0] && text.length === 1) return;
        const c = after && this.len() ? this.c + 1 : this.c, at = { r: this.r, c };
        let t = [...text];
        for (let i = 1; i < n; i++) t = [...t.slice(0, -1), t[t.length - 1] + text[0], ...text.slice(1)];
        this.replace(at, at, t);
        this.c = t.length === 1 ? c + t[0].length - 1 : c;
      }
      this.clamp();
      this.want = this.c;
    }

    *open(below, n) {
      const ind = indentOf(this.line);
      const r = this.r + (below ? 1 : 0);
      this.splice(r, 0, ind);
      this.r = r;
      this.c = ind.length;
      const typed = yield* this.insert(1, true);
      for (let i = 1; i < n; i++) { this.splice(this.r + 1, 0, typed ? ind + typed : ''); this.r++; this.c = Math.max(0, ind.length + typed.length - 1); }
    }

    // Insert mode until Escape. `auto` marks an auto-indented line, whose indent goes away if nothing is typed.
    *insert(n, auto) {
      this.mode = 'insert';
      this.pending = '';
      let typed = '';
      for (;;) {
        const k = yield* this.key();
        if (k === '<Esc>') break;
        const s = this.line, c = this.c;
        if (k === '<CR>') {
          const ind = indentOf(s), blank = auto && !s.trim();
          this.splice(this.r, 1, blank ? '' : s.slice(0, c), ind.slice(0, Math.max(c, blank ? ind.length : 0)) + s.slice(c).trimStart());
          this.r++;
          this.c = Math.min(ind.length, this.len());
          auto = true;
          typed = '';
          n = 1;
        } else if (k === '<BS>') {
          if (c) { this.setLine(s.slice(0, c - 1) + s.slice(c)); this.c--; }
          else if (this.r) { const p = this.len(this.r - 1); this.splice(this.r - 1, 2, this.lines[this.r - 1] + s); this.r--; this.c = p; }
          typed = typed.slice(0, -1);
        } else if (k === '<Del>') this.setLine(s.slice(0, c) + s.slice(c + 1));
        else if (k === '<Left>') this.c = Math.max(0, c - 1);
        else if (k === '<Right>') this.c = Math.min(s.length, c + 1);
        else if (k === '<Up>' || k === '<Down>') { this.r = Math.max(0, Math.min(this.last_, this.r + (k === '<Up>' ? -1 : 1))); this.c = Math.min(c, this.len()); }
        else {
          const t = k === '<Tab>' ? SHIFT : k;
          if (t.length > 1 && k !== '<Tab>') continue;
          this.setLine(s.slice(0, c) + t + s.slice(c));
          this.c += t.length;
          typed += t;
          auto = false;
        }
      }
      if (n > 1 && typed) { const s = this.line; this.setLine(s.slice(0, this.c) + typed.repeat(n - 1) + s.slice(this.c)); this.c += typed.length * (n - 1); }
      if (auto && !this.line.trim()) { this.setLine(''); this.c = 0; }
      this.c = Math.max(0, this.c - 1);
      this.want = this.c;
      return typed;
    }

    // ---- visual mode ----
    selection() {
      let s = this.anchor, e = { r: this.r, c: this.c };
      if (before(e, s)) [s, e] = [e, s];
      if (this.mode === 'vline') return { type: 'l', s, e };
      const n = this.len(e.r);
      if (e.c >= n && e.r < this.last_) return { type: 'c', s, e: { r: e.r + 1, c: 0 } };
      return { type: 'c', s, e: { r: e.r, c: Math.min(e.c + 1, n) } };
    }
    *visual(mode) {
      this.mode = mode;
      this.anchor = { r: this.r, c: this.c };
      for (;;) {
        this.pending = '';
        const [n, k] = yield* this.countKey();
        const lines = () => ({ ...this.selection(), type: 'l', s: { r: Math.min(this.r, this.anchor.r), c: 0 }, e: { r: Math.max(this.r, this.anchor.r), c: 0 } });
        switch (k) {
          case '<Esc>': return;
          case 'v': case 'V': { const m = k === 'v' ? 'visual' : 'vline'; if (this.mode === m) return; this.mode = m; break; }
          case 'o': case 'O': { const a = this.anchor; this.anchor = { r: this.r, c: this.c }; this.r = a.r; this.c = a.c; this.want = this.c; break; }
          case 'i': case 'a': {
            const x = this.object(k === 'a', yield* this.key());
            if (!x) break;
            this.anchor = x.s;
            this.r = x.e.r;
            if (x.type === 'l' && !x.inner) { this.mode = 'vline'; this.c = 0; } else this.c = x.inner ? x.e.c : Math.max(0, x.e.c - 1);
            this.want = this.c;
            break;
          }
          case 'd': case 'x': case '<Del>': return yield* this.operate('d', this.selection());
          case 'D': case 'X': return yield* this.operate('d', lines());
          case 'c': case 's': return yield* this.operate('c', this.selection());
          case 'S': case 'R': case 'C': return yield* this.operate('c', lines());
          case 'y': return yield* this.operate('y', this.selection());
          case 'Y': return yield* this.operate('y', lines());
          case '>': case '<': for (let i = 0; i < (n || 1); i++) yield* this.operate(k, lines()); return;
          case 'u': case 'gu': return yield* this.operate('gu', this.selection());
          case 'U': case 'gU': return yield* this.operate('gU', this.selection());
          case '~': case 'g~': return yield* this.operate('g~', this.selection());
          case 'J': { const x = lines(); return this.join(x.s.r, Math.max(x.e.r, x.s.r + 1)); }
          case 'r': {
            const ch = yield* this.key();
            if (ch.length > 1) return;
            const x = this.selection();
            if (x.type === 'l') { x.s = { r: x.s.r, c: 0 }; x.e = { r: x.e.r, c: this.len(x.e.r) }; }
            this.replace(x.s, x.e, this.slice(x.s, x.e).map((t) => ch.repeat(t.length)));
            this.r = x.s.r;
            this.c = x.s.c;
            return;
          }
          case 'p': case 'P': {
            const x = this.selection(), put = this.reg;
            const wasLast = x.type === 'l' ? x.e.r === this.last_ : x.e.c >= this.len(x.e.r);
            yield* this.operate('d', x);
            const cut = this.reg;
            this.reg = put;
            if (put.type === 'l' && x.type === 'c') { this.replace(x.s, x.s, ['', '']); this.r = x.s.r; this.paste(true, n || 1); }
            else if (put.type === 'c' && x.type === 'l') { this.splice(x.s.r, 0, ''); this.r = x.s.r; this.c = 0; this.paste(false, n || 1); }
            else { if (!wasLast || x.type === 'c') { this.r = x.s.r; this.c = x.s.c; } this.paste(x.type === 'l' && wasLast && this.lines.length > 0 && x.s.r > this.last_, n || 1); }
            this.reg = cut;
            return;
          }
          default: yield* this.move(k, n);
        }
      }
    }
  }

  root.Vim = Vim;
  if (typeof module !== 'undefined') module.exports = Vim;
})(typeof window !== 'undefined' ? window : globalThis);
