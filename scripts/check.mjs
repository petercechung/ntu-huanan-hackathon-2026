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
