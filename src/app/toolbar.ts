import type { EditorStore } from './store';

export type Orientation = 'vertical' | 'horizontal';

/** Toolbar position as fractions of the free space, so it survives resizing. */
export interface ToolbarPrefs {
  x: number;
  y: number;
  orient: Orientation;
  /** Saved from a phone-width window, where the bar is always horizontal. */
  narrow?: boolean;
}

const EDGE = 10;
const NARROW_QUERY = '(max-width: 820px)';

/** Makes the tool palette float over the canvas: drag it anywhere, flip it horizontal or vertical. */
export function createToolbar(store: EditorStore, wrap: HTMLElement, saved: Partial<ToolbarPrefs> | null, persist: (p: ToolbarPrefs) => void): void {
  const bar = wrap.querySelector<HTMLElement>('#toolbar');
  const grip = wrap.querySelector<HTMLElement>('#tb-grip');
  const orientBtn = wrap.querySelector<HTMLElement>('#tb-orient');
  const snapBtn = wrap.querySelector<HTMLElement>('#tb-snap');
  if (!bar || !grip || !orientBtn || !snapBtn) throw new Error('Toolbar markup is missing.');

  const state = { orient: (saved?.orient ?? 'vertical') as Orientation };
  let fractions: { x: number; y: number } = { x: 0, y: 0.5 };
  // The desktop placement is kept aside while the window is phone-width.
  const savedDesktop =
    saved && typeof saved.x === 'number' && typeof saved.y === 'number' && !saved.narrow ? ({ x: saved.x, y: saved.y, orient: saved.orient ?? 'vertical' } satisfies ToolbarPrefs) : null;
  let desktop: ToolbarPrefs | null = savedDesktop;

  // Phones (single-column layout) get a horizontal bar along the bottom.
  const narrowQuery = window.matchMedia(NARROW_QUERY);
  const isNarrow = (): boolean => narrowQuery.matches;

  const defaultFractions = (): { x: number; y: number } => (state.orient === 'horizontal' ? { x: 0.5, y: 1 } : { x: 0, y: 0.5 });

  const apply = (): void => {
    bar.dataset.orient = state.orient;
    const freeX = Math.max(0, wrap.clientWidth - bar.offsetWidth - EDGE * 2);
    const freeY = Math.max(0, wrap.clientHeight - bar.offsetHeight - EDGE * 2);
    const fx = Math.min(1, Math.max(0, fractions.x));
    const fy = Math.min(1, Math.max(0, fractions.y));
    bar.style.left = `${Math.round(EDGE + fx * freeX)}px`;
    bar.style.top = `${Math.round(EDGE + fy * freeY)}px`;
  };

  const save = (): void => {
    const p: ToolbarPrefs = { x: fractions.x, y: fractions.y, orient: state.orient };
    if (isNarrow()) persist({ ...p, narrow: true });
    else {
      desktop = p;
      persist(p);
    }
  };

  /** Applies the placement for the current window width: bottom bar on phones, the desktop position otherwise. */
  const restore = (): void => {
    if (isNarrow()) {
      state.orient = 'horizontal';
      fractions = { x: 0.5, y: 1 };
    } else if (desktop) {
      state.orient = desktop.orient;
      fractions = { x: desktop.x, y: desktop.y };
    } else {
      state.orient = 'vertical';
      fractions = defaultFractions();
    }
  };

  const setOrient = (o: Orientation): void => {
    if (state.orient === o) return;
    const wasDefault = Math.abs(fractions.x - defaultFractions().x) < 1e-9 && Math.abs(fractions.y - defaultFractions().y) < 1e-9;
    state.orient = o;
    if (wasDefault || isNarrow()) fractions = defaultFractions();
    apply();
    save();
  };

  const reset = (): void => {
    if (isNarrow()) {
      state.orient = 'horizontal';
      fractions = { x: 0.5, y: 1 };
    } else {
      state.orient = 'vertical';
      fractions = defaultFractions();
    }
    apply();
    save();
  };

  restore();

  // ---- dragging by the grip -------------------------------------------------
  let drag: { sx: number; sy: number; left: number; top: number; x: number; y: number } | null = null;
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      grip.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer may already be gone */
    }
    const r = bar.getBoundingClientRect();
    const w = wrap.getBoundingClientRect();
    drag = { sx: e.clientX, sy: e.clientY, left: r.left - w.left, top: r.top - w.top, x: e.clientX, y: e.clientY };
    bar.classList.add('dragging');
  });
  grip.addEventListener('pointermove', (e) => {
    const d = drag;
    if (!d) return;
    d.x = e.clientX;
    d.y = e.clientY;
    const maxLeft = Math.max(0, wrap.clientWidth - bar.offsetWidth);
    const maxTop = Math.max(0, wrap.clientHeight - bar.offsetHeight);
    const left = Math.min(maxLeft, Math.max(0, d.left + e.clientX - d.sx));
    const top = Math.min(maxTop, Math.max(0, d.top + e.clientY - d.sy));
    bar.style.left = `${Math.round(left)}px`;
    bar.style.top = `${Math.round(top)}px`;
    fractions = { x: maxLeft > 0 ? left / maxLeft : 0, y: maxTop > 0 ? top / maxTop : 0 };
  });
  const endDrag = (): void => {
    if (!d0(drag)) return;
    const d = drag;
    drag = null;
    bar.classList.remove('dragging');
    // Dropping near a side docks vertically; near the top or bottom it goes horizontal.
    // Phone-width windows always use the horizontal bar.
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const left = bar.offsetLeft;
    const top = bar.offsetTop;
    const nearX = left < w * 0.12 || left + bar.offsetWidth > w - w * 0.12;
    const nearY = top < h * 0.12 || top + bar.offsetHeight > h - h * 0.12;
    const next = isNarrow() ? 'horizontal' : nearX && !nearY ? 'vertical' : nearY && !nearX ? 'horizontal' : state.orient;
    if (next !== state.orient) {
      state.orient = next;
      // Keep the grip under the pointer across the flip instead of jumping.
      bar.dataset.orient = next;
      const b = bar.getBoundingClientRect();
      const g = grip.getBoundingClientRect();
      const wr = wrap.getBoundingClientRect();
      const maxLeft = Math.max(0, w - bar.offsetWidth);
      const maxTop = Math.max(0, h - bar.offsetHeight);
      const l = Math.min(maxLeft, Math.max(0, d.x - wr.left - (g.left - b.left) - g.width / 2));
      const t = Math.min(maxTop, Math.max(0, d.y - wr.top - (g.top - b.top) - g.height / 2));
      fractions = { x: maxLeft > 0 ? l / maxLeft : 0, y: maxTop > 0 ? t / maxTop : 0 };
    }
    apply();
    save();
  };
  const d0 = <T>(v: T | null): v is T => v !== null;
  grip.addEventListener('pointerup', endDrag);
  grip.addEventListener('pointercancel', endDrag);
  grip.addEventListener('dblclick', reset);
  grip.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    setOrient(state.orient === 'vertical' ? 'horizontal' : 'vertical');
  });

  orientBtn.addEventListener('click', () => setOrient(state.orient === 'vertical' ? 'horizontal' : 'vertical'));
  snapBtn.addEventListener('click', () => store.setSnap(!store.snap));

  const sync = (): void => {
    snapBtn.setAttribute('aria-pressed', String(store.snap));
    snapBtn.classList.toggle('active', store.snap);
  };
  store.on('ui', sync);
  sync();

  // Crossing the phone breakpoint swaps between the bottom bar and the desktop placement.
  // The bar itself is observed too, so a layout that changes its size re-anchors it.
  let wasNarrow = isNarrow();
  const ro = new ResizeObserver(() => {
    if (isNarrow() !== wasNarrow) {
      wasNarrow = isNarrow();
      restore();
    }
    apply();
  });
  ro.observe(wrap);
  ro.observe(bar);
  // Position synchronously: in a background tab animation frames may not run for a while.
  apply();
}
