import { GRIDS, GRID_LIST } from '../grids/grids';
import {
  INK,
  PAPER,
  TOOL_LABEL,
  type Tool,
  buildDocArrangement,
  defaultDocument,
  internStyle,
  sanitizeDocument,
  slugify,
  stylesFromDoc,
} from '../model/document';
import { STARTERS, buildStarterDocument } from '../model/starters';
import { SHAPE_LABEL, type Shape, fitCorners, isClosedShape, shapeCorners } from '../model/shapes';
import { buildSvg, downloadBlob } from './exportSvg';
import { icon, type IconName } from './icons';
import type { EditorStore } from './store';
import { fillInsideShape } from './tools';

export const PALETTE = [INK, '#FFFFFF', '#9CA3AF', '#EF4444', '#F97316', '#F59E0B', '#10B981', '#0EA5E9', '#4F46E5', '#8B5CF6', '#EC4899'];
const BG_PALETTE = [PAPER, INK];

export const TOOL_HINT: Record<Tool, string> = {
  select: 'Click a shape to select · drag to move · corners to scale',
  direct: 'Drag a corner to round it · Alt+click a corner to sharpen it · drag the shape to move it',
  fill: 'Click to fill · drag to paint · Alt erases',
  erase: 'Click a cell to clear it',
  line: 'Drag to draw · Shift: 45° steps',
  rect: 'Drag to draw · Shift: square · Alt: from centre',
  ellipse: 'Drag to draw · Shift: circle · Alt: from centre',
  polygon: 'Drag from the centre · Shift: 45° steps',
  pen: 'Click: corner · drag: curve · click the first point to close · Shift+click segment: add point · Alt+click point: remove',
  move: 'Drag to move the active grid',
  pan: 'Drag to pan',
};

const SHAPE_ICON: Record<Shape['kind'], IconName> = { line: 'line', rect: 'rect', ellipse: 'ellipse', polygon: 'polygon', path: 'pen' };

const SHAPE_HINT: Record<Shape['kind'], string> = {
  line: 'A line cuts every cell it crosses. Set its outline width to 0 to use it as an invisible cutting guide.',
  rect: 'A rectangle cuts the cells it crosses. Drag its corners with the Select tool to scale it.',
  ellipse: 'An ellipse cuts the cells it crosses. Drag its corners with the Select tool to scale it.',
  polygon: 'A regular polygon with 3–12 sides. Drag its corners with the Select tool to scale it.',
  path: 'With the Pen tool: drag anchors and handles to edit · Shift+click a segment adds a point · Alt+click a point removes it · click a smooth point to make it a corner.',
};

const $ = <T extends Element = HTMLElement>(sel: string): T => {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el as T;
};

/** Actions implemented outside the panels (wired in main.ts). */
export interface UiHooks {
  newDocument: () => void;
  openProject: () => void;
  saveProject: () => void;
  exportLogo: () => void;
  openAi: () => void;
  openDelivery: () => void;
  zoomBy: (factor: number) => void;
  zoomReset: () => void;
  zoomFit: () => void;
  showShortcuts: () => void;
}

export interface UiActions {
  newDocument: () => Promise<void>;
  openProject: () => void;
  saveProject: () => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function toast(message: string): void {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/** The confirmation still waiting for an answer, if any. */
let pendingConfirm: ((ok: boolean) => void) | null = null;

export function confirmDialog(opts: { title: string; message: string; ok?: string }): Promise<boolean> {
  const dlg = $<HTMLDialogElement>('#confirm-dialog');
  const form = dlg.querySelector('form');
  if (!form) throw new Error('Confirm dialog form is missing.');
  $('#confirm-title').textContent = opts.title;
  $('#confirm-message').textContent = opts.message;
  $('#confirm-ok').textContent = opts.ok ?? 'Continue';
  return new Promise((resolve) => {
    const ac = new AbortController();
    const done = (ok: boolean): void => {
      pendingConfirm = null;
      ac.abort();
      resolve(ok);
    };
    // A dialog that is somehow still open counts as dismissed, not confirmed.
    pendingConfirm?.(false);
    pendingConfirm = done;
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void): void =>
      el.addEventListener(type, fn, { signal: ac.signal });
    // Buttons answer from the submit event and Escape from cancel, so the caller resumes at once;
    // `close` only has to catch programmatic closes. Escape leaves returnValue untouched.
    on(form, 'submit', (e) => done((e.submitter as HTMLButtonElement | null)?.value === 'confirm'));
    on(dlg, 'cancel', () => done(false));
    on(dlg, 'close', () => done(dlg.returnValue === 'confirm'));
    dlg.returnValue = '';
    if (dlg.open) dlg.close();
    dlg.showModal();
  });
}

/** A slider drag (or one arrow-key press) is a single undo entry. */
const transactional = (input: HTMLElement, store: EditorStore): void => {
  input.addEventListener('pointerdown', () => store.begin());
  input.addEventListener('keydown', () => store.begin());
  for (const evt of ['pointerup', 'keyup', 'change', 'blur']) input.addEventListener(evt, () => store.endTransaction());
};

/** Wires the panels, toolbar, status bar and top bar to the store. */
export function createUi(store: EditorStore, hooks: UiHooks): UiActions {
  const nameInput = $<HTMLInputElement>('#doc-name');
  const layerList = $<HTMLUListElement>('#layer-list');
  const typeSelect = $<HTMLSelectElement>('#layer-type');
  const density = $<HTMLInputElement>('#layer-density');
  const densityOut = $<HTMLOutputElement>('#density-out');
  const densityLabel = $<HTMLElement>('#density-label');
  const rotation = $<HTMLInputElement>('#layer-rotation');
  const rotationOut = $<HTMLOutputElement>('#rotation-out');
  const xIn = $<HTMLInputElement>('#layer-x');
  const xOut = $<HTMLOutputElement>('#x-out');
  const yIn = $<HTMLInputElement>('#layer-y');
  const yOut = $<HTMLOutputElement>('#y-out');
  const polyBox = $<HTMLElement>('#polygon-defaults');
  const polySides = $<HTMLInputElement>('#poly-sides');
  const polySidesOut = $<HTMLOutputElement>('#poly-sides-out');
  const swatches = $<HTMLElement>('#swatches');
  const bgSwatches = $<HTMLElement>('#bg-swatches');
  const shapeSwatches = $<HTMLElement>('#shape-swatches');
  const targetFill = $<HTMLButtonElement>('#target-fill');
  const targetStroke = $<HTMLButtonElement>('#target-stroke');
  const chipFill = $<HTMLElement>('#chip-fill');
  const chipStroke = $<HTMLElement>('#chip-stroke');
  const strokeWidthField = $<HTMLElement>('#stroke-width-field');
  const strokeWidth = $<HTMLInputElement>('#stroke-width');
  const strokeWidthOut = $<HTMLOutputElement>('#stroke-width-out');
  const shapeSection = $<HTMLElement>('#shape-section');
  const shapeTitle = $<HTMLElement>('#shape-title');
  const shapeHint = $<HTMLElement>('#shape-hint');
  const shapeStrokeW = $<HTMLInputElement>('#shape-stroke-w');
  const shapeStrokeWOut = $<HTMLOutputElement>('#shape-stroke-w-out');
  const shapeClosed = $<HTMLInputElement>('#shape-closed');
  const shapeVisible = $<HTMLInputElement>('#shape-visible');
  const fillInsideRow = $<HTMLElement>('#fill-inside-row');
  const shapesSection = $<HTMLElement>('#shapes-section');
  const shapeList = $<HTMLElement>('#shape-list');
  const shapesCount = $<HTMLElement>('#shapes-count');
  const statusTool = $<HTMLElement>('#status-tool');
  const statusCells = $<HTMLElement>('#status-cells');
  const statusFilled = $<HTMLElement>('#status-filled');
  const statusHint = $<HTMLElement>('#status-hint');
  const undoBtn = $<HTMLButtonElement>('[data-act="undo"]');
  const redoBtn = $<HTMLButtonElement>('[data-act="redo"]');
  const gridToggle = $<HTMLButtonElement>('#grid-toggle');
  const snapToggle = $<HTMLButtonElement>('#snap-toggle');
  const panelToggle = $<HTMLButtonElement>('#panel-toggle');
  const startersEl = $<HTMLElement>('#starters');
  const starterList = $<HTMLElement>('#starter-list');
  const fileInput = $<HTMLInputElement>('#file-input');
  const isPhone = (): boolean => window.matchMedia('(max-width: 820px)').matches;

  typeSelect.innerHTML = GRID_LIST.map((g) => `<option value="${g.type}">${g.name}</option>`).join('');

  // ---- grid layers ----------------------------------------------------------
  const renderLayers = (): void => {
    const { doc, activeLayerId } = store;
    layerList.innerHTML = doc.layers
      .map((l) => {
        const def = GRIDS[l.type];
        const active = l.id === activeLayerId;
        return (
          `<li class="layer${active ? ' active' : ''}${l.visible ? '' : ' off'}" data-id="${l.id}" role="option" aria-selected="${active}">` +
          `<span class="layer-icon">${def.icon}</span><span class="layer-name">${def.name}</span><span class="layer-meta">${l.density}</span>` +
          `<button class="btn-icon-sm" data-act="toggle" title="${l.visible ? 'Hide grid' : 'Show grid'}" aria-label="${l.visible ? 'Hide grid' : 'Show grid'}">${icon(l.visible ? 'eye' : 'eyeOff', 15)}</button>` +
          (doc.layers.length > 1 ? `<button class="btn-icon-sm" data-act="remove" title="Remove grid" aria-label="Remove grid">${icon('x', 15)}</button>` : '') +
          `</li>`
        );
      })
      .join('');
    const l = store.activeLayer;
    if (l) {
      const def = GRIDS[l.type];
      typeSelect.value = l.type;
      density.min = String(def.min);
      density.max = String(def.max);
      density.value = String(l.density);
      densityOut.textContent = String(l.density);
      densityLabel.textContent = def.densityLabel;
      rotation.value = String(l.rotation);
      rotationOut.textContent = `${l.rotation}°`;
      xIn.value = String(l.x);
      xOut.textContent = String(l.x);
      yIn.value = String(l.y);
      yOut.textContent = String(l.y);
    }
  };

  for (const input of [density, rotation, xIn, yIn]) transactional(input, store);
  density.addEventListener('input', () => store.updateLayer(store.activeLayerId, { density: Number(density.value) }));
  rotation.addEventListener('input', () => store.updateLayer(store.activeLayerId, { rotation: Number(rotation.value) }));
  xIn.addEventListener('input', () => store.updateLayer(store.activeLayerId, { x: Number(xIn.value) }));
  yIn.addEventListener('input', () => store.updateLayer(store.activeLayerId, { y: Number(yIn.value) }));
  typeSelect.addEventListener('change', () => {
    store.begin();
    store.updateLayer(store.activeLayerId, { type: typeSelect.value as (typeof GRID_LIST)[number]['type'] });
    store.endTransaction();
  });

  layerList.addEventListener('click', (e) => {
    const li = (e.target as HTMLElement).closest('li');
    const id = li?.dataset.id;
    if (!id) return;
    const act = (e.target as HTMLElement).closest('button')?.dataset.act;
    if (act === 'toggle') store.toggleLayer(id);
    else if (act === 'remove') store.removeLayer(id);
    else store.setActiveLayer(id);
  });

  polySides.addEventListener('input', () => store.setPolygonSides(Number(polySides.value)));

  // ---- cell style --------------------------------------------------------------
  const swatchMarkup = (colours: string[], withNone: boolean): string =>
    (withNone ? `<button class="swatch swatch-none" data-color="none" title="None" role="radio" aria-checked="false" aria-label="None"></button>` : '') +
    colours
      .map((c) => {
        const white = c.toUpperCase() === '#FFFFFF';
        return `<button class="swatch${white ? ' swatch-white' : ''}" data-color="${c}" style="--c:${c}" title="${c}" role="radio" aria-checked="false" aria-label="Colour ${c}"></button>`;
      })
      .join('') +
    `<label class="swatch swatch-custom" title="Custom colour" style="--c:conic-gradient(#ef4444,#f59e0b,#10b981,#3b82f6,#8b5cf6,#ec4899,#ef4444)"><input type="color" aria-label="Custom colour" /></label>`;

  /** Builds a swatch row; `apply` receives a colour or null for "None". */
  const buildSwatches = (host: HTMLElement, colours: string[], withNone: boolean, apply: (c: string | null) => void): HTMLInputElement => {
    host.innerHTML = swatchMarkup(colours, withNone);
    const custom = host.querySelector<HTMLInputElement>('input[type="color"]');
    if (!custom) throw new Error('Custom colour input missing.');
    host.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('.swatch[data-color]');
      if (!b?.dataset.color) return;
      apply(b.dataset.color === 'none' ? null : b.dataset.color);
    });
    custom.addEventListener('input', () => apply(custom.value));
    return custom;
  };

  const applyStyleColor = (c: string | null): void => {
    if (store.styleTarget === 'fill') store.setStyle({ fill: c });
    else store.setStyle({ stroke: c, width: c && !store.current.stroke ? 2 : store.current.width });
  };
  const customStyle = buildSwatches(swatches, PALETTE, true, applyStyleColor);
  const customBg = buildSwatches(bgSwatches, BG_PALETTE, false, (c) => c && store.setBackground(c));
  const customShape = buildSwatches(shapeSwatches, PALETTE, false, (c) => store.selectedShapeId && c && store.updateShapeStyle(store.selectedShapeId, { color: c }));

  const markSwatches = (host: HTMLElement, current: string | null, custom: HTMLInputElement): void => {
    let known = false;
    host.querySelectorAll<HTMLElement>('.swatch[data-color]').forEach((b) => {
      const on = current !== null && (b.dataset.color === 'none' ? false : b.dataset.color?.toLowerCase() === current.toLowerCase());
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
      known = known || on;
    });
    host.querySelector<HTMLElement>('.swatch-none')?.classList.toggle('active', current === null);
    host.querySelector<HTMLElement>('.swatch-custom')?.classList.toggle('active', !known && current !== null);
    if (!known && current) custom.value = current.length === 7 ? current : PAPER;
  };

  const chip = (el: HTMLElement, color: string | null, outline: boolean): void => {
    el.style.setProperty('--c', color ?? 'transparent');
    el.classList.toggle('none', !outline && color === null);
    el.classList.toggle('outline', outline && color !== null);
    el.title = outline ? (color ? `Outline ${color}` : 'No outline') : color ? `Fill ${color}` : 'No fill';
  };

  const syncStyle = (): void => {
    const cur = store.current;
    const isFill = store.styleTarget === 'fill';
    targetFill.classList.toggle('active', isFill);
    targetStroke.classList.toggle('active', !isFill);
    targetFill.setAttribute('aria-selected', String(isFill));
    targetStroke.setAttribute('aria-selected', String(!isFill));
    chip(chipFill, cur.fill, false);
    chip(chipStroke, cur.stroke, true);
    const hasStroke = cur.stroke !== null;
    strokeWidthField.hidden = isFill || !hasStroke;
    strokeWidth.value = String(cur.width);
    strokeWidthOut.textContent = cur.width ? String(cur.width) : '–';
    markSwatches(swatches, isFill ? cur.fill : cur.stroke, customStyle);
    markSwatches(bgSwatches, store.doc.background, customBg);
    const sel = store.selectedShape;
    markSwatches(shapeSwatches, sel ? sel.style.color : null, customShape);
  };

  targetFill.addEventListener('click', () => store.setStyleTarget('fill'));
  targetStroke.addEventListener('click', () => store.setStyleTarget('stroke'));
  transactional(strokeWidth, store);
  strokeWidth.addEventListener('input', () => store.setStyle({ width: Number(strokeWidth.value) }));
  $('#style-swap').addEventListener('click', () => {
    const cur = store.current;
    store.setStyle({ fill: cur.stroke, stroke: cur.fill, width: cur.fill ? cur.width || 2 : 0 });
  });
  $('#style-default').addEventListener('click', () => {
    store.current = internStyle(INK, null);
    store.setStyle({});
  });

  // ---- selected shape ------------------------------------------------------------
  const shapeInputs = new Map<string, HTMLInputElement>();
  document.querySelectorAll<HTMLInputElement>('#shape-controls input[type="range"]').forEach((el) => shapeInputs.set(el.closest<HTMLElement>('[data-shape-field]')!.dataset.shapeField!, el));

  const renderShape = (): void => {
    const s = store.selectedShape;
    shapeSection.hidden = !s;
    if (!s) return;
    shapeTitle.textContent = s.name || SHAPE_LABEL_NAME(s);
    shapeHint.textContent = SHAPE_HINT[s.kind];
    const shapeField = (name: string): HTMLElement | null => shapeSection.querySelector<HTMLElement>(`[data-shape-field="${name}"]`);
    const show = (name: string, on: boolean): void => {
      const el = shapeField(name);
      if (el) el.hidden = !on;
    };
    const set = (name: string, value: number, out: string): void => {
      const el = shapeInputs.get(name);
      const o = shapeField(name)?.querySelector('output');
      if (el) el.value = String(value);
      if (o) o.textContent = out;
    };
    show('w', s.kind === 'rect');
    show('h', s.kind === 'rect');
    show('rx', s.kind === 'ellipse');
    show('ry', s.kind === 'ellipse');
    show('r', s.kind === 'polygon');
    show('sides', s.kind === 'polygon');
    show('rotation', s.kind === 'rect' || s.kind === 'ellipse' || s.kind === 'polygon');
    show('anchors', s.kind === 'path');
    show('corners', s.kind === 'rect' || s.kind === 'polygon');
    const anchorsOut = document.querySelector<HTMLOutputElement>('#shape-anchors-out');
    if (s.kind === 'rect') {
      set('w', Math.round(s.w), String(Math.round(s.w)));
      set('h', Math.round(s.h), String(Math.round(s.h)));
      set('rotation', Math.round(s.rotation), `${Math.round(s.rotation)}°`);
    } else if (s.kind === 'ellipse') {
      set('rx', Math.round(s.rx), String(Math.round(s.rx)));
      set('ry', Math.round(s.ry), String(Math.round(s.ry)));
      set('rotation', Math.round(s.rotation), `${Math.round(s.rotation)}°`);
    } else if (s.kind === 'polygon') {
      set('r', Math.round(s.r), String(Math.round(s.r)));
      set('sides', s.sides, String(s.sides));
      set('rotation', Math.round(s.rotation), `${Math.round(s.rotation)}°`);
    }
    if (s.kind === 'rect' || s.kind === 'polygon') {
      // One slider for every corner; the Direct select tool rounds them one by one.
      const corners = shapeCorners(s);
      const uniform = corners.every((c) => Math.abs(c.r - corners[0].r) < 0.5);
      const cap = Math.floor(Math.min(...corners.map((c) => c.max)));
      const el = shapeInputs.get('corners');
      if (el) el.max = String(Math.max(1, cap));
      set('corners', uniform ? Math.round(corners[0].r) : Math.round(Math.max(...corners.map((c) => c.r))), uniform ? String(Math.round(corners[0].r)) : 'mixed');
    }
    if (anchorsOut) anchorsOut.textContent = s.kind === 'path' ? `${s.anchors.length} points` : '';
    shapeStrokeW.value = String(s.style.width);
    shapeStrokeWOut.textContent = s.style.width ? String(s.style.width) : 'none';
    shapeClosed.hidden = s.kind !== 'path';
    shapeClosed.checked = s.kind === 'path' && s.closed;
    shapeVisible.checked = s.visible;
    fillInsideRow.hidden = !isClosedShape(s);
    markSwatches(shapeSwatches, s.style.color, customShape);
  };

  const SHAPE_LABEL_NAME = (s: Shape): string => SHAPE_LABEL[s.kind];

  for (const [name, el] of shapeInputs) {
    transactional(el, store);
    el.addEventListener('input', () => {
      const id = store.selectedShapeId;
      if (!id) return;
      const v = Number(el.value);
      store.updateShape(id, (s) => {
        switch (name) {
          case 'w': if (s.kind === 'rect') s.w = v; break;
          case 'h': if (s.kind === 'rect') s.h = v; break;
          case 'rx': if (s.kind === 'ellipse') s.rx = v; break;
          case 'ry': if (s.kind === 'ellipse') s.ry = v; break;
          case 'r': if (s.kind === 'polygon') s.r = v; break;
          case 'sides':
            if (s.kind === 'polygon') {
              s.sides = Math.round(v);
              s.corners = fitCorners(s.corners, s.sides);
            }
            break;
          case 'corners': if (s.kind === 'rect' || s.kind === 'polygon') s.corners = s.corners.map(() => v); break;
          case 'rotation': if (s.kind !== 'line' && s.kind !== 'path') s.rotation = v; break;
        }
      }, true);
    });
  }
  transactional(shapeStrokeW, store);
  shapeStrokeW.addEventListener('input', () => store.selectedShapeId && store.updateShapeStyle(store.selectedShapeId, { width: Number(shapeStrokeW.value) }));
  shapeStrokeW.addEventListener('input', () => {
    shapeStrokeWOut.textContent = Number(shapeStrokeW.value) ? shapeStrokeW.value : 'none';
  });
  shapeClosed.addEventListener('change', () => {
    const id = store.selectedShapeId;
    if (id) store.updateShape(id, (s) => { if (s.kind === 'path') s.closed = shapeClosed.checked; });
  });
  shapeVisible.addEventListener('change', () => store.selectedShapeId && store.toggleShapeVisible(store.selectedShapeId));

  // ---- shapes list -----------------------------------------------------------------
  const renderShapeList = (): void => {
    const { shapes } = store.doc;
    shapesSection.hidden = shapes.length === 0;
    shapesCount.textContent = String(shapes.length);
    shapeList.innerHTML = shapes
      .map((s) => {
        const active = s.id === store.selectedShapeId;
        return (
          `<li class="shape-item${active ? ' active' : ''}${s.visible ? '' : ' off'}" data-id="${s.id}" role="option" aria-selected="${active}">` +
          `<span class="shape-icon">${icon(SHAPE_ICON[s.kind], 15)}</span><span class="layer-name">${escapeHtml(s.name || SHAPE_LABEL[s.kind])}</span>` +
          `<button class="btn-icon-sm" data-act="toggle" title="${s.visible ? 'Hide shape' : 'Show shape'}" aria-label="${s.visible ? 'Hide shape' : 'Show shape'}">${icon(s.visible ? 'eye' : 'eyeOff', 15)}</button>` +
          `<button class="btn-icon-sm" data-act="remove" title="Delete shape" aria-label="Delete shape">${icon('trash', 15)}</button>` +
          `</li>`
        );
      })
      .join('');
  };
  shapeList.addEventListener('click', (e) => {
    const li = (e.target as HTMLElement).closest('li');
    const id = li?.dataset.id;
    if (!id) return;
    const act = (e.target as HTMLElement).closest('button')?.dataset.act;
    if (act === 'toggle') store.toggleShapeVisible(id);
    else if (act === 'remove') store.removeShape(id);
    else store.selectShape(id);
  });

  // ---- status, tools, history -----------------------------------------------------
  const renderStatus = (): void => {
    const t = store.spaceDown ? 'pan' : store.tool;
    statusTool.textContent = TOOL_LABEL[t];
    statusCells.textContent = `${store.arr.faces.length} cells`;
    statusFilled.textContent = `${store.styles.size} painted`;
    statusHint.textContent = store.snap ? TOOL_HINT[t] : `${TOOL_HINT[t]} · snap off`;
    startersEl.hidden = store.styles.size > 0 || store.doc.shapes.length > 0;
    polyBox.hidden = store.tool !== 'polygon';
    polySides.value = String(store.polygonSides);
    polySidesOut.textContent = String(store.polygonSides);
  };

  const syncTools = (): void => {
    document.querySelectorAll<HTMLElement>('.tool[data-tool]').forEach((b) => {
      const on = b.dataset.tool === store.tool;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    gridToggle.setAttribute('aria-pressed', String(store.showGrid));
    gridToggle.classList.toggle('active', store.showGrid);
    snapToggle.setAttribute('aria-pressed', String(store.snap));
    snapToggle.classList.toggle('active', store.snap);
    syncStyle();
    renderShape();
  };

  const renderHistory = (): void => {
    undoBtn.disabled = !store.canUndo;
    redoBtn.disabled = !store.canRedo;
  };

  const renderDoc = (): void => {
    if (nameInput.value !== store.doc.name) nameInput.value = store.doc.name;
    renderLayers();
    renderShapeList();
    syncStyle();
  };

  document.querySelectorAll<HTMLElement>('.tool[data-tool]').forEach((b) => {
    b.addEventListener('click', () => store.setTool(b.dataset.tool as Tool));
  });

  nameInput.addEventListener('input', () => store.rename(nameInput.value.slice(0, 80)));
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') nameInput.blur();
  });

  // ---- global action buttons ---------------------------------------------------
  document.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!btn || btn.closest('#layer-list') || btn.closest('#shape-list')) return;
    const sel = store.selectedShapeId;
    switch (btn.dataset.act) {
      case 'new': hooks.newDocument(); break;
      case 'open': hooks.openProject(); break;
      case 'save-project': hooks.saveProject(); break;
      case 'undo': store.undo(); break;
      case 'redo': store.redo(); break;
      case 'export': hooks.exportLogo(); break;
      case 'ai': hooks.openAi(); break;
      case 'delivery': hooks.openDelivery(); break;
      case 'add-layer': store.addLayer('square'); break;
      case 'duplicate-shape':
        if (sel) {
          store.duplicateShape(sel);
          toast('Duplicated in place · drag the copy where you want it');
        }
        break;
      case 'delete-shape': if (sel) store.removeShape(sel); break;
      case 'fill-inside': {
        const n = sel ? fillInsideShape(store, sel, store.current) : 0;
        toast(n ? `Filled ${n} cell${n === 1 ? '' : 's'}` : 'Every cell inside already has a style');
        break;
      }
      case 'toggle-grid': store.setShowGrid(!store.showGrid); break;
      case 'toggle-snap': store.setSnap(!store.snap); break;
      case 'toggle-panel': {
        if (isPhone()) {
          const open = document.body.classList.toggle('panel-open');
          btn.setAttribute('aria-pressed', String(open));
        } else {
          const collapsed = document.body.classList.toggle('panel-collapsed');
          btn.setAttribute('aria-pressed', String(!collapsed));
        }
        break;
      }
      case 'shortcuts': hooks.showShortcuts(); break;
      case 'zoom-out': hooks.zoomBy(1 / 1.25); break;
      case 'zoom-in': hooks.zoomBy(1.25); break;
      case 'zoom-reset': hooks.zoomReset(); break;
      case 'zoom-fit': hooks.zoomFit(); break;
    }
  });

  // ---- starters -------------------------------------------------------------------
  const thumbs = STARTERS.map((s) => {
    const doc = buildStarterDocument(s);
    const arr = buildDocArrangement(doc);
    // Decorative thumbnails: hide them from assistive tech so the button's name is read once.
    return buildSvg(doc, arr, stylesFromDoc(doc, arr), { background: true, grid: false }).replace('<svg ', '<svg aria-hidden="true" focusable="false" ');
  });
  starterList.innerHTML = STARTERS.map((s, i) => `<button class="starter" data-starter="${s.id}" title="Start from: ${s.name}">${thumbs[i]}<span>${s.name}</span></button>`).join('');
  starterList.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-starter]');
    const s = STARTERS.find((x) => x.id === b?.dataset.starter);
    if (s) store.replaceDocument(buildStarterDocument(s));
  });

  // ---- project files -----------------------------------------------------------------
  const openProject = (): void => fileInput.click();

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const doc = sanitizeDocument(JSON.parse(await file.text()));
      if (!doc) {
        toast('That file is not a valid My Logo Design project.');
        return;
      }
      store.replaceDocument(doc, true);
      toast(`Opened "${doc.name}"`);
    } catch {
      toast('The project file could not be read.');
    }
  });

  const saveProject = (): void => {
    downloadBlob(new Blob([JSON.stringify(store.doc, null, 2)], { type: 'application/json' }), `${slugify(store.doc.name)}.my-logo-design.json`);
    toast('Project saved');
  };

  const newDocument = async (): Promise<void> => {
    if (store.styles.size > 0 || store.doc.shapes.length > 0) {
      const ok = await confirmDialog({ title: 'Start a new logo?', message: 'Your current artwork will be cleared. You can still undo this.', ok: 'New logo' });
      if (!ok) return;
    }
    store.replaceDocument(defaultDocument());
  };

  panelToggle.setAttribute('aria-pressed', String(!document.body.classList.contains('panel-collapsed')));

  store.on('geometry', () => { renderLayers(); renderShapeList(); renderStatus(); renderShape(); });
  store.on('fills', renderStatus);
  store.on('ui', () => { syncTools(); renderStatus(); renderShapeList(); });
  store.on('history', renderHistory);
  store.on('doc', renderDoc);
  renderDoc();
  renderStatus();
  syncTools();
  renderHistory();

  return { newDocument, openProject, saveProject };
}

const escapeHtml = (s: string): string => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
