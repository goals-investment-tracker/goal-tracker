// Optional: run the calculation tests from a terminal with `node js/run-tests.mjs`
import { runTests } from './calc.test.js';
const r = runTests();
for (const t of r) console.log((t.pass ? 'PASS ' : 'FAIL ') + t.name + (t.detail ? '  [' + t.detail + ']' : ''));
const failed = r.filter(t => !t.pass).length;
console.log(`\n${r.length - failed} of ${r.length} passed`);
process.exit(failed ? 1 : 0);
