// Renders docs/sample-bill.pdf from the built app with realistic sample data (never touches real data).
// Usage: npm run sample-bill
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const electron = require('electron');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'docs', 'sample-bill.pdf');
fs.mkdirSync(path.dirname(out), { recursive: true });
if (fs.existsSync(out)) fs.rmSync(out);

const env = { ...process.env, KINLEY_SAMPLE_PDF: out };
delete env.ELECTRON_RUN_AS_NODE;
const r = spawnSync(electron, [root], { env, stdio: 'inherit', timeout: 60_000 });
if (r.status !== 0 || !fs.existsSync(out)) {
  console.error('Sample bill was not produced.');
  process.exit(1);
}
console.log(`Wrote ${path.relative(root, out)}`);
