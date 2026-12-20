/**
 * Launches the Electron desktop app from source.
 *
 * Runs `electron .` with ELECTRON_RUN_AS_NODE removed from the environment:
 * some IDEs and terminals set that variable, which would make electron.exe
 * behave as plain Node instead of starting the app. Extra arguments are passed
 * through to Electron (e.g. `npm run desktop -- --remote-debugging-port=9222`).
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronPath, ['.', ...process.argv.slice(2)], { stdio: 'inherit', env });
child.on('error', (err) => {
  console.error(`Could not start Electron: ${err.message}`);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});
