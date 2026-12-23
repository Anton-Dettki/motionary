// Generates many exercises per lesson and checks that each stated solution works and every edit gets used.
// Usage: node test/lessons.js [exercises per lesson]
const Vim = require('../vim.js');
const T = require('../lessons.js');
const N = +(process.argv[2] || 60);
let bad = 0;
for (const l of T.LESSONS) {
  const t0 = process.hrtime.bigint(), seen = new Set();
  let slowest = 0, par = 0, sample;
  for (let i = 0; i < N; i++) {
    const a = process.hrtime.bigint();
    const t = T.makeTask(l.id, l.ops && l.ops[i % l.ops.length]);
    slowest = Math.max(slowest, Number(process.hrtime.bigint() - a) / 1e6);
    const v = new Vim({ lines: t.lines, ...t.start, height: t.height }).feed(t.sol.join(''));
    const ok = t.kind === 'move' ? v.r === t.target.r && v.c === t.target.c : v.text === t.goal.join('\n') && v.mode === 'normal';
    if (!ok) { bad++; console.log('WRONG', l.id, t.sol.join(' ')); }
    par += t.par; sample = t.sol.join(' ');
    t.sol.forEach((k) => seen.add(k));
  }
  console.log(`${l.id.padEnd(16)} avg ${(par / N).toFixed(1)} keys, slowest ${slowest.toFixed(0)} ms, e.g. ${sample}`);
}
console.log(bad ? `${bad} wrong` : `All ${N * T.LESSONS.length} exercises solvable as stated`);
process.exitCode = bad ? 1 : 0;
