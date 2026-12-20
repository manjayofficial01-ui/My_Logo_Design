import type { EditorStore } from './store';
import type { Viewport } from './viewport';
import type { CanvasApi } from './tools';
import { toast } from './ui';

const SHORTCUTS: Array<[string, string]> = [
  ['V', 'Select and move shapes'],
  ['A', 'Direct select: drag any corner to curve it'],
  ['B', 'Fill cells'],
  ['E', 'Erase cells'],
  ['L', 'Line'],
  ['R', 'Rectangle · Shift: square · Alt: from centre'],
  ['O', 'Ellipse · Shift: circle · Alt: from centre'],
  ['N', 'Polygon · drag from the centre'],
  ['P', 'Pen · click: corner · drag: curve'],
  ['M', 'Move the active grid'],
  ['H|Space', 'Pan the canvas'],
  ['Alt', 'Hold to erase while filling'],
  ['S', 'Snap to grid points on / off'],
  ['G', 'Show or hide the grid'],
  ['Ctrl|Z', 'Undo'],
  ['Ctrl|Shift|Z', 'Redo'],
  ['Ctrl|D', 'Duplicate the selected shape'],
  ['Ctrl|E', 'Export logo'],
  ['Ctrl|S', 'Save project file'],
  ['Ctrl|0', 'Fit artboard'],
  ['Ctrl|1', 'Zoom to 100%'],
  ['+|−', 'Zoom in / out'],
  ['←|↑|→|↓', 'Nudge the selected shape, or the active grid · Shift for ×10'],
  ['Enter', 'Pen: finish the path'],
  ['Backspace', 'Pen: remove the last anchor'],
  ['Shift|Click', 'Pen: add an anchor on a segment'],
  ['Alt|Click', 'Pen: remove an anchor'],
  ['Esc', 'Cancel the current drag / deselect'],
  ['?', 'Keyboard shortcuts'],
];

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const label = (k: string): string => k.replace('Ctrl', isMac ? '⌘' : 'Ctrl');

export function renderShortcuts(): void {
  const body = document.querySelector('#shortcuts-body');
  if (!body) return;
  body.innerHTML =
    '<table class="shortcut-table">' +
    SHORTCUTS.map(
      ([keys, what]) =>
        `<tr><td>${keys.split('|').map((k) => `<kbd>${label(k)}</kbd>`).join('<span class="key-sep">+</span>')}</td><td>${what}</td></tr>`,
    ).join('') +
    '</table>';
}

export interface ShortcutContext {
  store: EditorStore;
  vp: Viewport;
  canvas: CanvasApi;
  saveProject: () => void;
  exportLogo: () => void;
  showShortcuts: () => void;
}

const isEditable = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** Global keyboard shortcuts. Never fires while typing in a field or with a dialog open. */
export function bindShortcuts(ctx: ShortcutContext): void {
  const { store, vp, canvas } = ctx;
  const dialogOpen = (): boolean => document.querySelector('dialog[open]') !== null;

  window.addEventListener('keydown', (e) => {
    if (dialogOpen()) return;
    if (e.key === 'Escape') {
      canvas.cancel();
      return;
    }
    if (isEditable(e.target)) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();

    if (e.key === 'Alt') {
      e.preventDefault();
      store.setKeyState(store.spaceDown, true);
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      store.setKeyState(true, store.altDown);
      return;
    }
    if (mod) {
      switch (k) {
        case 'z': e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); return;
        case 'y': e.preventDefault(); store.redo(); return;
        case 's': e.preventDefault(); ctx.saveProject(); return;
        case 'e': e.preventDefault(); ctx.exportLogo(); return;
        case 'd':
          e.preventDefault();
          if (store.selectedShapeId) {
            store.duplicateShape(store.selectedShapeId);
            toast('Duplicated in place · drag the copy where you want it');
          }
          return;
        case '0': e.preventDefault(); vp.fit(); return;
        case '1': e.preventDefault(); vp.zoomTo(1); return;
        case '=': case '+': e.preventDefault(); vp.zoomBy(1.25); return;
        case '-': e.preventDefault(); vp.zoomBy(0.8); return;
      }
      return;
    }
    switch (k) {
      case 'v': store.setTool('select'); return;
      case 'a': store.setTool('direct'); return;
      case 'b': store.setTool('fill'); return;
      case 'e': store.setTool('erase'); return;
      case 'l': store.setTool('line'); return;
      case 'r': store.setTool('rect'); return;
      case 'o': store.setTool('ellipse'); return;
      case 'n': store.setTool('polygon'); return;
      case 'p': store.setTool('pen'); return;
      case 'm': store.setTool('move'); return;
      case 'h': store.setTool('pan'); return;
      case 'g': store.setShowGrid(!store.showGrid); return;
      case 's': store.setSnap(!store.snap); return;
      case '?': ctx.showShortcuts(); return;
      case '=': case '+': vp.zoomBy(1.25); return;
      case '-': vp.zoomBy(0.8); return;
      case 'enter':
        if (store.tool === 'pen') canvas.finishPen();
        return;
      case 'backspace':
      case 'delete':
        if (canvas.penActive()) canvas.penUndoAnchor();
        else if (store.selectedShapeId) store.removeShape(store.selectedShapeId);
        return;
      case 'arrowleft': case 'arrowright': case 'arrowup': case 'arrowdown': {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0;
        const dy = k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0;
        if ((store.tool === 'select' || store.tool === 'direct') && store.selectedShapeId) store.nudgeShape(store.selectedShapeId, dx, dy);
        else store.nudgeLayer(dx, dy);
        return;
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === 'Alt') {
      e.preventDefault();
      store.setKeyState(store.spaceDown, false);
    } else if (e.code === 'Space') {
      store.setKeyState(false, store.altDown);
    }
  });
  window.addEventListener('blur', () => store.setKeyState(false, false));
}
