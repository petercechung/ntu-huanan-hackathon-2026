// Usage: node scripts/smoke.mjs https://<worker>.workers.dev
const base = (process.argv[2] || 'http://127.0.0.1:8771').replace(/\/$/, '');
const paths = ['/', '/ask-first/', '/inheritance/', '/session-dna/', '/cashpilot/', '/muleradar/', '/agentgate/', '/shared/llm.js'];
let bad = 0;
for (const p of paths) {
  const r = await fetch(base + p);
  console.log(r.status, p);
  if (r.status !== 200) bad++;
}
process.exit(bad ? 1 : 0);
