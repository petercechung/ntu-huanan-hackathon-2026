// Syntax-check every JS file under site/ and run the inheritance engine tests if present.
import { readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) { if (!f.startsWith('.')) walk(p); }
    else if (f.endsWith('.js')) files.push(p);
  }
})('site');
for (const f of files) execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });
console.log(`node --check OK: ${files.length} files`);
if (existsSync('site/inheritance/tests.js')) {
  execFileSync(process.execPath, ['tests.js'], { cwd: 'site/inheritance', stdio: 'inherit' });
}
// LifePath engine: closed-form + reproducibility self-test.
{
  const { createRequire } = await import('node:module');
  const E = createRequire(import.meta.url)('../site/lifepath/engine.js');
  const base = { age: 32, endAge: 95, retireAge: 60, living: 70, retireSpend: 60, pension: 3,
    salaryPts: [[25, 100], [65, 220]], events: [], gradeIdx: 1, seed: 1, paths: 200, zeroVol: false,
    assets: { cash: 260, bond: 0, twEq: 70, glEq: 20, usd: 50, reValue: 0, reMortgage: 0, mortgagePay: 0, payoffAge: 0, rent: 0,
      insCV: 25, insRate: 2.25, premium: 6, premiumUntil: 45, annuity: 0, annuityAge: 65 },
    A: { cash: { mu: 1.5, sd: 0.5 }, bond: { mu: 3.5, sd: 6 }, twEq: { mu: 7.5, sd: 20 }, glEq: { mu: 7, sd: 16 }, usd: { mu: 2, sd: 6 }, re: { mu: 2.5, sd: 7 }, infl: 2 } };
  const r = E.selfTest(base);
  if (!r.ok) { console.error(r.text); process.exit(1); }
  console.log('PASS lifepath engine self-test');
}
