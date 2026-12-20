'use strict';

/**
 * My_Logo_Design — Electron main process.
 *
 * The built web app (dist/) is served from a private, secure `app://` scheme so
 * that localStorage, CompressionStream and crypto APIs behave exactly as they do
 * on https, while every byte stays on the local machine. The renderer runs with
 * context isolation, sandboxing and no Node access; the preload exposes only a
 * tiny printing bridge.
 */

const {
  app,
  BrowserWindow,
  Menu,
  ipcMain,
  nativeTheme,
  protocol,
  screen,
  session,
  shell,
} = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const APP_SCHEME = 'app';
const APP_HOST = 'logo-grid';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const APP_ID = 'studio.logogrid.desktop';
const DIST_DIR = path.join(__dirname, '..', 'dist');
const ICON_PATH = path.join(__dirname, '..', 'build', 'icon.ico');
const DEV_URL = process.env.LOGO_GRID_DEV_URL || '';
const PRINT_MAX_CHARS = 60 * 1024 * 1024;

const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.woff2', 'font/woff2'],
  ['.woff', 'font/woff'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
]);

// The editor needs no remote code; only its own bundle, inline styles,
// data/blob images and the user-configured AI endpoints are allowed.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "connect-src 'self' https: http:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-src 'none'",
].join('; ');

let mainWindow = null;

// Print documents are held in memory and served from app://…/__print/<token>,
// so printing never touches the disk (and cannot race with antivirus scans).
const printDocs = new Map();
let printSeq = 0;

// A standard, secure scheme gives the renderer a real origin (app://logo-grid)
// so storage and secure-context APIs work offline. Must run before app ready.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

// ---- static file handler ------------------------------------------------------

async function handleAppRequest(request) {
  try {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) return new Response('Not found', { status: 404 });

    if (url.pathname.startsWith('/__print/')) {
      const html = printDocs.get(url.pathname.slice('/__print/'.length));
      if (!html) return new Response('Not found', { status: 404 });
      return new Response(html, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      });
    }

    let rel = decodeURIComponent(url.pathname);
    if (rel === '' || rel === '/') rel = '/index.html';

    const root = path.normalize(DIST_DIR + path.sep);
    const target = path.normalize(path.join(DIST_DIR, rel));
    if (target !== path.normalize(DIST_DIR) && !target.startsWith(root)) {
      return new Response('Forbidden', { status: 403 });
    }

    const data = await fsp.readFile(target);
    const ext = path.extname(target).toLowerCase();
    const headers = {
      'Content-Type': MIME.get(ext) || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    };
    if (ext === '.html') headers['Content-Security-Policy'] = CSP;
    return new Response(data, { status: 200, headers });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

// ---- window state -------------------------------------------------------------

function windowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function clampInt(value, min, max, fallback) {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
}

function loadWindowState() {
  const fallback = { width: 1440, height: 920 };
  try {
    const raw = JSON.parse(fs.readFileSync(windowStatePath(), 'utf8'));
    const width = clampInt(raw.width, 1024, 6000, fallback.width);
    const height = clampInt(raw.height, 700, 4000, fallback.height);
    const state = { width, height, maximized: Boolean(raw.maximized) };
    if (Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
      // Only restore the position if a meaningful part of the window is on a
      // display that still exists (monitors get unplugged).
      const x = Math.round(raw.x);
      const y = Math.round(raw.y);
      const visible = screen.getAllDisplays().some((display) => {
        const area = display.workArea;
        const overlapX = Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
        const overlapY = Math.min(y + height, area.y + area.height) - Math.max(y, area.y);
        return overlapX >= 160 && overlapY >= 80;
      });
      if (visible) {
        state.x = x;
        state.y = y;
      }
    }
    return state;
  } catch {
    return fallback;
  }
}

function saveWindowState(win) {
  try {
    const maximized = win.isMaximized();
    const bounds = maximized ? win.getNormalBounds() : win.getBounds();
    fs.mkdirSync(path.dirname(windowStatePath()), { recursive: true });
    fs.writeFileSync(windowStatePath(), JSON.stringify({ ...bounds, maximized }, null, 2), 'utf8');
  } catch {
    // Window geometry is a convenience; never fail a close because of it.
  }
}

// ---- helpers --------------------------------------------------------------------

function openExternal(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') void shell.openExternal(parsed.toString());
  } catch {
    // Ignore malformed URLs.
  }
}

function sanitizeFileName(name) {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 180);
  return cleaned || 'download';
}

// ---- printing -------------------------------------------------------------------

function registerIpc() {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    packaged: app.isPackaged,
  }));

  // The delivery studio sends a complete standalone guidelines document. It is
  // served from memory to a hidden, sandboxed window and printed with
  // backgrounds enabled so colour swatches and dark panels survive. The visible
  // window is untouched.
  ipcMain.handle('print:guide', async (_event, html) => {
    if (typeof html !== 'string' || html.length < 100 || html.length > PRINT_MAX_CHARS) {
      return { ok: false, error: 'The print document was empty or too large.' };
    }
    const token = `p${Date.now()}-${++printSeq}`;
    printDocs.set(token, html);
    let printer = null;
    try {
      printer = new BrowserWindow({
        show: false,
        width: 900,
        height: 1200,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          spellcheck: false,
        },
      });
      printer.webContents.on('did-fail-load', (_e, code, description, url) => {
        console.error(`[print] failed to load ${url}: ${description} (${code})`);
      });
      await printer.loadURL(`${APP_ORIGIN}/__print/${token}`);
      await printer.webContents.executeJavaScript(
        `(async () => {
          try { await document.fonts.ready; } catch {}
          await Promise.all(Array.from(document.images).map((img) => (img.decode ? img.decode().catch(() => null) : null)));
          return true;
        })()`,
        true,
      );
      return await new Promise((resolve) => {
        printer.webContents.print(
          { silent: false, printBackground: true, pageSize: 'A4', margins: { marginType: 'none' } },
          (success, failureReason) => resolve({ ok: success, error: failureReason || '' }),
        );
      });
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      printDocs.delete(token);
      if (printer && !printer.isDestroyed()) printer.destroy();
    }
  });
}

// ---- session & menu ---------------------------------------------------------------

function configureSession() {
  const ses = session.defaultSession;

  // The editor needs no camera, microphone, geolocation, notifications or
  // clipboard permissions; deny everything by default.
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);

  // Every download (ZIP, HTML guidelines, project files, exports) goes through a
  // native Save dialog that starts in the user's Downloads folder.
  ses.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({
      title: 'Save file',
      defaultPath: path.join(app.getPath('downloads'), sanitizeFileName(item.getFilename())),
    });
  });
}

function configureMenu() {
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
  } else {
    // The editor has its own top bar; a native menu would only duplicate or
    // shadow its keyboard shortcuts (Ctrl+Z, Ctrl+S, Ctrl+E …).
    Menu.setApplicationMenu(null);
  }
}

// ---- window -----------------------------------------------------------------------

function createWindow() {
  const state = loadWindowState();
  const win = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    title: 'My_Logo_Design — Logo Grid Studio',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111111' : '#f5f5f5',
    icon: app.isPackaged ? undefined : ICON_PATH,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webSecurity: true,
    },
  });
  mainWindow = win;

  if (state.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', () => saveWindowState(win));
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  // Keep the window on the local app; send any http(s) link to the browser.
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${APP_ORIGIN}/`)) {
      event.preventDefault();
      openExternal(url);
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });

  // DevTools are available in development builds only (or with an explicit env
  // flag for troubleshooting an installed copy).
  win.webContents.on('before-input-event', (event, input) => {
    const allowed = !app.isPackaged || process.env.LOGO_GRID_DEVTOOLS === '1';
    if (!allowed || input.type !== 'keyDown') return;
    const isToggle =
      input.key === 'F12' ||
      (input.control && input.shift && input.key.toLowerCase() === 'i') ||
      (input.meta && input.alt && input.key.toLowerCase() === 'i');
    if (isToggle) {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit' && !win.isDestroyed()) {
      win.webContents.reload();
    }
  });

  if (DEV_URL) void win.loadURL(DEV_URL);
  else void win.loadURL(`${APP_ORIGIN}/index.html`);

  return win;
}

// ---- lifecycle ----------------------------------------------------------------------

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.setAppUserModelId(APP_ID);

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    protocol.handle(APP_SCHEME, handleAppRequest);
    registerIpc();
    configureSession();
    configureMenu();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
