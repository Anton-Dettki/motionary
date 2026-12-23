// Runs random commands through vim.js and through real Neovim, and compares text and cursor.
// Usage: node test/against-nvim.js [cases] [seed]
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const Vim = require('../vim.js');

let seed = (+(process.argv[3] || 1) * 7919393) % 2147483648;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
for (let i = 0; i < 20; i++) rnd(2);
const pick = (a) => a[rnd(a.length)];

const TEXTS = [
  ['function greet(name, mood) {', '  const text = "hi " + name;', '', '  if (mood === "loud") {', '    return text.toUpperCase();', '  }', '  return [text, "ok"];', '}'],
  ['alpha beta  gamma-delta', '', '', 'one, two; three', '  indented line here', 'a', '', 'last words in file.'],
  ['.card { color: red; }', '', '#main > .item {', '  margin: 0 auto;', '  padding: 4px 8px;', '}', '', '.x { }'],
];
const count = () => pick(['', '', '', '2', '3']);
const char = () => pick([...'aetor ,("']);
const motion = () => {
  const k = pick(['h', 'j', 'k', 'l', 'w', 'b', 'e', 'W', 'B', 'E', 'ge', 'gE', '0', '^', '$', 'gg', 'G', '{', '}', '%', 'f', 't', 'F', 'T', '/', '?', '*', '#', '_', '+', '-']);
  if ('ftFT'.includes(k)) return count() + k + char() + pick(['', '', ';', ',']);
  if (k === '/' || k === '?') return k + pick(['te', 'in', 'a']) + '<CR>' + pick(['', 'n', 'N']);
  if (k === '0' || k === '%' || k === '^') return k;
  return count() + k;
};
const single = () => { const m = motion(); return m.replace(/([ftFT].)[;,]$/, '$1').replace(/<CR>[nN]$/, '<CR>'); };
const object = () => pick(['i', 'a']) + pick(['w', 'W', 'p', '"', '(', '{', '[']);
const target = () => (rnd(3) ? single() : object());
const edit = () => pick([
  () => count() + pick(['x', 'X', 'D', 'J', '~', 'dd', '>>', '<lt><lt>', 'p', 'P', 'gUU', 'guu']),
  () => 'd' + target(), () => 'd' + target(), () => 'c' + target() + 'new<Esc>', () => 'y' + target() + pick(['p', 'P', '']),
  () => count() + 'dd' + pick(['p', 'P', 'kp']), () => count() + 'yy' + pick(['p', 'jP', '2p']), () => pick(['gu', 'gU', 'g~', '>']) + target(),
  () => count() + pick(['i', 'a', 'I', 'A', 'o', 'O', 's', 'S', 'C', 'cc']) + pick(['foo', 'x y', '']) + '<Esc>',
  () => 'r' + pick(['z', '-']), () => pick(['dw', 'x', 'dd', 'cwhey<Esc>', 'A;<Esc>', 'daw']) + pick(['j.', 'w.', '..']),
  () => 'o' + pick(['one<CR>two', 'if x<CR>', '<CR>y']) + '<Esc>', () => 'ione<CR>two<BS><Esc>',
  () => pick(['v', 'V']) + single() + pick(['', single()]) + pick(['d', 'cnew<Esc>', 'yP', '~', '>', 'od', 'J', 'rz']),
  () => 'v' + object() + pick(['d', 'cnew<Esc>', 'U']),
  () => pick(['dw', 'dd', 'cwhey<Esc>', '3x']) + pick(['u', 'wxuu', 'u<C-r>']),
])();

const N = +(process.argv[2] || 4000);
const cases = Array.from({ length: N }, () => {
  const lines = pick(TEXTS), r = rnd(lines.length);
  return { lines, r, c: rnd(Math.max(1, lines[r].length)), keys: rnd(4) ? edit() : motion() + motion() };
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'motionary-'));
const inF = path.join(dir, 'in.json'), outF = path.join(dir, 'out.json'), lua = path.join(dir, 'run.lua');
fs.writeFileSync(inF, JSON.stringify(cases));
fs.writeFileSync(lua, `
vim.cmd('set startofline sw=2 et ai nosmartindent noswapfile undolevels=1000 belloff=all shortmess+=sS noincsearch')
vim.cmd('mapclear | mapclear!') -- default plugins remap %, * and Y
local cases = vim.json.decode(table.concat(vim.fn.readfile('${inF}'), '\\n'))
local out = {}
for i, t in ipairs(cases) do
  vim.cmd('enew!')
  vim.bo.autoindent = true
  local ul = vim.bo.undolevels
  vim.bo.undolevels = -1
  vim.api.nvim_buf_set_lines(0, 0, -1, false, t.lines)
  vim.bo.undolevels = 1000
  vim.fn.setreg('"', '')
  vim.fn.setreg('/', '')
  vim.api.nvim_win_set_cursor(0, { t.r + 1, t.c })
  pcall(vim.api.nvim_feedkeys, vim.api.nvim_replace_termcodes(t.keys, true, true, true), 'tx', false)
  local p = vim.api.nvim_win_get_cursor(0)
  out[i] = { text = table.concat(vim.api.nvim_buf_get_lines(0, 0, -1, false), '\\n'), r = p[1] - 1, c = p[2] }
end
vim.fn.writefile({ vim.json.encode(out) }, '${outF}')
vim.cmd('qa!')
`);
execFileSync('nvim', ['--clean', '--headless', '-l', lua], { stdio: 'ignore', timeout: 50000 });
const real = JSON.parse(fs.readFileSync(outF, 'utf8'));
fs.rmSync(dir, { recursive: true });

const bad = [];
cases.forEach((t, i) => {
  let got;
  try {
    const v = new Vim(t).feed(t.keys.replace(/<lt>/g, '<'));
    if (v.mode !== 'normal') v.feed(['<Esc>']);
    got = { text: v.text, r: v.r, c: v.c };
  } catch (e) { got = { text: 'CRASH ' + e.message, r: 0, c: 0 }; }
  const want = real[i], skipCursor = /u|<C-r>/.test(t.keys) && !/gu|foo/.test(t.keys);
  if (got.text !== want.text || (!skipCursor && (got.r !== want.r || got.c !== want.c))) bad.push({ ...t, got, want });
});
console.log(`${N - bad.length} of ${N} match Neovim`);
const show = new Map();
for (const b of bad) if (!show.has(b.keys)) show.set(b.keys, b);
for (const b of [...show.values()].slice(0, +(process.env.SHOW || 25))) {
  const textDiff = b.got.text !== b.want.text;
  console.log(`\n${JSON.stringify(b.keys)} at ${b.r},${b.c} on ${JSON.stringify(b.lines[b.r])} (text ${TEXTS.indexOf(b.lines)})  got ${b.got.r},${b.got.c} want ${b.want.r},${b.want.c}`);
  if (textDiff) console.log('  got  ' + JSON.stringify(b.got.text) + '\n  want ' + JSON.stringify(b.want.text));
}
process.exitCode = bad.length ? 1 : 0;
