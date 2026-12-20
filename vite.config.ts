import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Single source of truth for the app's version: package.json.
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
const now = new Date();
const pad = (n: number): string => String(n).padStart(2, '0');
const buildId = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.${pad(now.getHours())}${pad(now.getMinutes())}`;

export default defineConfig({
  // Relative base so the built app works from any sub-folder or static host.
  base: './',
  build: { target: 'es2022' },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_ID__: JSON.stringify(buildId),
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
