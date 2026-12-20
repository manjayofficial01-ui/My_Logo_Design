import type { EditorStore } from './store';
import { type CellStyle, parseStyle, sanitizeDocument, type LogoDocument } from '../model/document';
import type { ToolbarPrefs } from './toolbar';

/** v1 files were written by the first release (under the old product name); they are migrated on first load. */
const DOC_KEY = 'my_logo_design.document.v2';
const LEGACY_DOC_KEY = 'gridform.document.v1';
const PREFS_KEY = 'my_logo_design.prefs.v1';
const LEGACY_PREFS_KEY = 'gridform.prefs.v1';

export interface Prefs {
  tool?: string;
  style?: CellStyle;
  styleTarget?: 'fill' | 'stroke';
  showGrid?: boolean;
  snap?: boolean;
  polygonSides?: number;
  toolbar?: ToolbarPrefs;
  panelCollapsed?: boolean;
}

export type SaveStatus = 'saving' | 'saved' | 'error' | 'durable' | 'session';

export function loadLocal(): LogoDocument | null {
  try {
    const raw = localStorage.getItem(DOC_KEY) ?? localStorage.getItem(LEGACY_DOC_KEY);
    return raw ? sanitizeDocument(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveLocal(doc: LogoDocument): boolean {
  try {
    localStorage.setItem(DOC_KEY, JSON.stringify(doc));
    return true;
  } catch {
    return false;
  }
}

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY) ?? localStorage.getItem(LEGACY_PREFS_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as Prefs;
    if (p.style) {
      const s = parseStyle({ fill: p.style.fill, stroke: p.style.stroke, width: p.style.width });
      if (!s) delete p.style;
    }
    return p;
  } catch {
    return {};
  }
}

export function savePrefs(prefs: Prefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* preferences are optional */
  }
}

/**
 * Debounced autosave. The local mirror always saves first (instant boot, no
 * account); when a `mirror` sink is supplied (Anna APS), the reported status
 * says truthfully whether the durable copy was accepted.
 */
export function createAutosave(
  store: EditorStore,
  delay = 800,
  mirror?: (doc: LogoDocument) => Promise<boolean>,
): { flush: () => void; onStatus: (fn: (s: SaveStatus) => void) => () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<(s: SaveStatus) => void>();
  const status = (s: SaveStatus): void => {
    for (const fn of listeners) fn(s);
  };
  const flush = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
    const doc = store.doc;
    if (!saveLocal(doc)) {
      status('error');
      return;
    }
    if (!mirror) {
      status('saved');
      return;
    }
    status('saving');
    void mirror(doc).then(
      (ok) => status(ok ? 'durable' : 'session'),
      () => status('session'),
    );
  };
  const schedule = (): void => {
    status('saving');
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, delay);
  };
  store.on('geometry', schedule);
  store.on('fills', schedule);
  store.on('doc', schedule);
  window.addEventListener('beforeunload', flush);
  return {
    flush,
    onStatus: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
