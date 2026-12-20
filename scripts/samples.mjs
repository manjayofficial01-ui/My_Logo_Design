// Writes one exported SVG per starter into ./samples (used for the README).
// Run with: npm run samples
import { spawnSync } from 'node:child_process';

const result = spawnSync('npx vitest run test/starters.test.ts', {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, WRITE_SAMPLES: '1' },
});
process.exit(result.status ?? 1);
