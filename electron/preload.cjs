'use strict';

/**
 * Preload bridge. Runs sandboxed with context isolation: the page only sees
 * `window.logoDesktop`, never Node or Electron objects.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('logoDesktop', {
  isDesktop: true,
  platform: process.platform,
  printGuide: (html) => ipcRenderer.invoke('print:guide', html),
  info: () => ipcRenderer.invoke('app:info'),
});
