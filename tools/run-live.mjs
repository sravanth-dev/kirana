// Runs the phase 6 and phase 8 browser tests against the live GitHub Pages site.
// Usage: node tools/run-live.mjs [url]
import { spawnSync } from 'node:child_process';

const url = process.argv[2] || 'https://sravanth-dev.github.io/kirana/';
const r = spawnSync('npx', ['playwright', 'test', 'tests/day.spec.js', 'tests/offline.spec.js', 'tests/scan-test.spec.js'], {
  stdio: 'inherit', shell: true, env: Object.assign({}, process.env, { BASE_URL: url }),
});
process.exit(r.status == null ? 1 : r.status);
