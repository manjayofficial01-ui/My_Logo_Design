import { migrateFills } from '../engine/region';
import type { Arrangement } from '../engine/types';
import { GRIDS } from '../grids/grids';
import {
  HISTORY_LIMIT,
  type CellStyle,
  DEFAULT_STYLE,
  type GridLayer,
  type LogoDocument,
  type Shape,
  type StrokeStyle,
  type Tool,
  buildDocArrangement,
  cloneDoc,
  cornersFromDoc,
  createLayer,
  internStyle,
  stylesFromDoc,
} from '../model/document';
import { cloneShape, translateShape } from '../model/shapes';

export type StoreEvent = 'geometry' | 'fills' | 'corners' | 'history' | 'ui' | 'doc';
type Listener = (detail: unknown) => void;

interface Snapshot {
  doc: LogoDocument;
  arr: Arrangement;
  styles: Map<number, CellStyle>;
  corners: Map<number, Map<number, number>>;
}

const sameDoc = (a: LogoDocument, b: LogoDocument): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Single source of truth for the editor.
 *
 * Document changes happen inside transactions: `begin()` snapshots the state,
 * mutations apply live, and `endTransaction()` pushes the snapshot onto the
 * undo stack once. A whole drag therefore yields a single undo entry, and
 * continuous gestures always migrate fills from the gesture's starting state
 * so rounding never accumulates across frames.
 */
export class EditorStore {
  doc: LogoDocument;
  arr: Arrangement;
  styles: Map<number, CellStyle>;
  /** Rounded corners of painted regions: face id → vertex id → radius. */
  corners: Map<number, Map<number, number>>;
  tool: Tool = 'fill';
  /** Style applied by the Fill tool. */
  current: CellStyle = DEFAULT_STYLE;
  /** Which part of `current` the palette edits. */
  styleTarget: 'fill' | 'stroke' = 'fill';
  activeLayerId = '';
  showGrid = true;
  spaceDown = false;
  altDown = false;
  /** Snap drawing to grid corners (line, shapes, pen). */
  snap = true;
  polygonSides = 6;
  selectedShapeId: string | null = null;

  private listeners = new Map<StoreEvent, Set<Listener>>();
  private undoStack: LogoDocument[] = [];
  private redoStack: LogoDocument[] = [];
  private tx: Snapshot | null = null;

  constructor(doc: LogoDocument) {
    this.doc = cloneDoc(doc);
    this.arr = buildDocArrangement(this.doc);
    this.styles = stylesFromDoc(this.doc, this.arr);
    this.corners = cornersFromDoc(this.doc, this.arr, this.styles);
    this.activeLayerId = this.doc.layers[this.doc.layers.length - 1]?.id ?? '';
    this.syncDoc();
  }

  get activeLayer(): GridLayer | undefined {
    return this.doc.layers.find((l) => l.id === this.activeLayerId);
  }

  get selectedShape(): Shape | undefined {
    return this.selectedShapeId ? this.doc.shapes.find((s) => s.id === this.selectedShapeId) : undefined;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  on(event: StoreEvent, fn: Listener): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }

  private emit(event: StoreEvent, detail?: unknown): void {
    const set = this.listeners.get(event);
    if (set) for (const fn of set) fn(detail);
  }

  // ---- document lifecycle -------------------------------------------------

  /** Writes the runtime style map back into the document (keyed by face key). */
  private syncDoc(): void {
    const fills: Record<string, CellStyle> = {};
    const seeds: Record<string, { x: number; y: number }> = {};
    for (const [id, style] of this.styles) {
      const f = this.arr.faces[id];
      fills[f.key] = style;
      seeds[f.key] = f.seed;
    }
    this.doc.fills = fills;
    this.doc.seeds = seeds;
    const corners: Record<string, Record<string, number>> = {};
    for (const [id, radii] of this.corners) {
      if (!this.styles.has(id) || !radii.size) continue;
      const out: Record<string, number> = {};
      for (const [v, r] of radii) out[String(v)] = r;
      corners[this.arr.faces[id].key] = out;
    }
    this.doc.corners = corners;
  }

  private rebuild(from: Snapshot | null): void {
    this.arr = buildDocArrangement(this.doc);
    this.styles = from ? migrateFills(from.arr, from.styles, this.arr) : stylesFromDoc(this.doc, this.arr);
    this.corners = from ? migrateFills(from.arr, from.corners, this.arr) : cornersFromDoc(this.doc, this.arr, this.styles);
    // Radii only make sense on styled faces, at vertices the face still has.
    for (const [id, radii] of this.corners) {
      if (!this.styles.has(id)) {
        this.corners.delete(id);
        continue;
      }
      const loop = new Set(this.arr.faces[id].loop.map((h) => this.arr.heFrom[h]));
      for (const v of radii.keys()) if (!loop.has(v)) radii.delete(v);
    }
    this.syncDoc();
    if (!this.doc.layers.some((l) => l.id === this.activeLayerId)) {
      this.activeLayerId = this.doc.layers[this.doc.layers.length - 1]?.id ?? '';
    }
    if (this.selectedShapeId && !this.doc.shapes.some((s) => s.id === this.selectedShapeId)) this.selectedShapeId = null;
    this.emit('geometry');
  }

  private load(doc: LogoDocument): void {
    this.doc = cloneDoc(doc);
    this.rebuild(null);
    this.emit('doc');
  }

  /** Replaces the document (New, starter, open, AI concept). Undoable unless history is reset. */
  replaceDocument(doc: LogoDocument, resetHistory = false): void {
    this.tx = null;
    if (resetHistory) {
      this.undoStack = [];
      this.redoStack = [];
    } else if (!sameDoc(doc, this.doc)) {
      this.undoStack.push(cloneDoc(this.doc));
      if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
      this.redoStack = [];
    }
    this.load(doc);
    this.emit('history');
  }

  // ---- transactions -------------------------------------------------------

  private snapshot(): Snapshot {
    return { doc: cloneDoc(this.doc), arr: this.arr, styles: new Map(this.styles), corners: new Map([...this.corners].map(([id, m]) => [id, new Map(m)])) };
  }

  private ensureTx(): Snapshot {
    if (!this.tx) this.tx = this.snapshot();
    return this.tx;
  }

  /** Starts a gesture. All changes until end/cancel become one undo entry. */
  begin(): void {
    this.ensureTx();
  }

  endTransaction(): void {
    if (!this.tx) return;
    const before = this.tx.doc;
    this.tx = null;
    if (sameDoc(before, this.doc)) return;
    this.undoStack.push(before);
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.emit('history');
  }

  cancelTransaction(): void {
    if (!this.tx) return;
    const before = this.tx.doc;
    this.tx = null;
    this.doc = cloneDoc(before);
    this.rebuild(null);
    this.emit('history');
  }

  /** One-shot change: mutate, rebuild geometry when asked, commit. */
  commit(mutator: (doc: LogoDocument) => void, geometry = false): void {
    this.ensureTx();
    mutator(this.doc);
    if (geometry) this.rebuild(this.tx);
    this.endTransaction();
  }

  /** Geometry change inside a gesture; fills migrate from the gesture's start. */
  updateGeometry(mutator: (doc: LogoDocument) => void): void {
    const tx = this.ensureTx();
    mutator(this.doc);
    this.rebuild(tx);
  }

  paint(id: number, style: CellStyle | null): void {
    this.ensureTx();
    if (style) this.styles.set(id, style);
    else this.styles.delete(id);
    this.syncDoc();
    this.emit('fills', [id]);
  }

  /** Rounds (r > 0) or sharpens (r = 0) one corner of a painted region. */
  setCornerRadius(faceId: number, vert: number, radius: number): void {
    this.ensureTx();
    let radii = this.corners.get(faceId);
    if (!radii) this.corners.set(faceId, (radii = new Map()));
    if (radius > 1e-6) radii.set(vert, radius);
    else radii.delete(vert);
    if (!radii.size) this.corners.delete(faceId);
    this.syncDoc();
    this.emit('corners', faceId);
  }

  // ---- shapes -------------------------------------------------------------

  private shapeById(id: string): Shape | undefined {
    return this.doc.shapes.find((s) => s.id === id);
  }

  /** Adds a shape (one undo entry) and selects it. */
  addShape(shape: Shape): Shape {
    this.commit((d) => {
      d.shapes.push(shape);
    }, true);
    this.selectedShapeId = shape.id;
    this.emit('ui');
    return shape;
  }

  selectShape(id: string | null): void {
    if (this.selectedShapeId === id) return;
    this.selectedShapeId = id;
    this.emit('ui');
  }

  /**
   * Mutates a shape in place. With `gesture` the change joins the current
   * transaction (call `endTransaction()` when the drag ends).
   */
  updateShape(id: string, mutate: (s: Shape) => void, gesture = false): void {
    const run = (d: LogoDocument): void => {
      const s = d.shapes.find((x) => x.id === id);
      if (s) mutate(s);
    };
    if (gesture) this.updateGeometry(run);
    else this.commit(run, true);
  }

  updateShapeStyle(id: string, patch: Partial<StrokeStyle>): void {
    this.updateShape(id, (s) => {
      if (patch.color !== undefined) s.style.color = patch.color.toLowerCase();
      if (patch.width !== undefined) s.style.width = Math.max(0, patch.width);
    });
  }

  removeShape(id: string): void {
    if (!this.shapeById(id)) return;
    this.commit((d) => {
      d.shapes = d.shapes.filter((s) => s.id !== id);
    }, true);
    if (this.selectedShapeId === id) this.selectShape(null);
  }

  duplicateShape(id: string): Shape | undefined {
    const src = this.shapeById(id);
    if (!src) return undefined;
    const copy = cloneShape(src);
    copy.id = `${src.id}-${Math.random().toString(36).slice(2, 8)}`;
    copy.name = src.name;
    this.commit((d) => {
      d.shapes.push(copy);
    }, true);
    this.selectedShapeId = copy.id;
    this.emit('ui');
    return copy;
  }

  toggleShapeVisible(id: string): void {
    this.updateShape(id, (s) => {
      s.visible = !s.visible;
    });
  }

  private nudgeTimer: ReturnType<typeof setTimeout> | null = null;

  /** Repeated arrow presses within 600ms share one undo entry. */
  private coalesceEnd(): void {
    if (this.nudgeTimer) clearTimeout(this.nudgeTimer);
    this.nudgeTimer = setTimeout(() => {
      this.nudgeTimer = null;
      this.endTransaction();
    }, 600);
  }

  nudgeShape(id: string, dx: number, dy: number): void {
    this.begin();
    this.updateGeometry((d) => {
      const s = d.shapes.find((x) => x.id === id);
      if (s) translateShape(s, dx, dy);
    });
    this.coalesceEnd();
  }

  // ---- history ------------------------------------------------------------

  undo(): void {
    this.endTransaction();
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push(cloneDoc(this.doc));
    this.load(prev);
    this.emit('history');
  }

  redo(): void {
    this.endTransaction();
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(cloneDoc(this.doc));
    this.load(next);
    this.emit('history');
  }

  // ---- layers -------------------------------------------------------------

  addLayer(type: GridLayer['type'] = 'square'): GridLayer {
    const layer = createLayer(type);
    this.commit((d) => {
      d.layers.push(layer);
    }, true);
    this.activeLayerId = layer.id;
    this.emit('ui');
    return layer;
  }

  removeLayer(id: string): void {
    if (this.doc.layers.length <= 1) return;
    this.commit((d) => {
      d.layers = d.layers.filter((l) => l.id !== id);
    }, true);
  }

  toggleLayer(id: string): void {
    this.commit((d) => {
      const l = d.layers.find((x) => x.id === id);
      if (l) l.visible = !l.visible;
    }, true);
  }

  updateLayer(id: string, patch: Partial<Pick<GridLayer, 'type' | 'density' | 'rotation' | 'x' | 'y'>>): void {
    this.updateGeometry((d) => {
      const l = d.layers.find((x) => x.id === id);
      if (!l) return;
      if (patch.type && patch.type !== l.type) {
        l.type = patch.type;
        const def = GRIDS[l.type];
        l.density = Math.min(def.max, Math.max(def.min, Math.round(l.density)));
      }
      if (patch.density !== undefined) l.density = Math.min(GRIDS[l.type].max, Math.max(GRIDS[l.type].min, Math.round(patch.density)));
      if (patch.rotation !== undefined) l.rotation = patch.rotation;
      if (patch.x !== undefined) l.x = patch.x;
      if (patch.y !== undefined) l.y = patch.y;
    });
  }

  /** Arrow-key nudge of the active grid. */
  nudgeLayer(dx: number, dy: number): void {
    this.begin();
    this.updateGeometry((d) => {
      const l = d.layers.find((x) => x.id === this.activeLayerId);
      if (!l) return;
      l.x = Math.max(-1000, Math.min(1000, l.x + dx));
      l.y = Math.max(-1000, Math.min(1000, l.y + dy));
    });
    this.coalesceEnd();
  }

  // ---- ui state -----------------------------------------------------------

  setTool(tool: Tool): void {
    if (this.tool === tool) return;
    this.tool = tool;
    this.emit('ui');
  }

  /** Updates the painting style; unknown parts keep their value. Pass null for "none". */
  setStyle(patch: { fill?: string | null; stroke?: string | null; width?: number }): void {
    const fill = patch.fill === undefined ? this.current.fill : patch.fill === null ? null : patch.fill.toLowerCase();
    const stroke = patch.stroke === undefined ? this.current.stroke : patch.stroke === null ? null : patch.stroke.toLowerCase();
    const width = patch.width === undefined ? this.current.width : patch.width;
    this.current = internStyle(fill, stroke, width);
    this.emit('ui');
  }

  setStyleTarget(target: 'fill' | 'stroke'): void {
    if (this.styleTarget === target) return;
    this.styleTarget = target;
    this.emit('ui');
  }

  setActiveLayer(id: string): void {
    if (this.activeLayerId === id) return;
    this.activeLayerId = id;
    this.emit('ui');
  }

  setShowGrid(show: boolean): void {
    this.showGrid = show;
    this.emit('ui');
  }

  setSnap(snap: boolean): void {
    this.snap = snap;
    this.emit('ui');
  }

  setPolygonSides(n: number): void {
    const v = Math.min(12, Math.max(3, Math.round(n)));
    if (this.polygonSides === v) return;
    this.polygonSides = v;
    this.emit('ui');
  }

  setKeyState(space: boolean, alt: boolean): void {
    if (this.spaceDown === space && this.altDown === alt) return;
    this.spaceDown = space;
    this.altDown = alt;
    this.emit('ui');
  }

  rename(name: string): void {
    this.doc.name = name;
    this.emit('doc');
  }

  setBackground(color: string): void {
    this.doc.background = color.toLowerCase();
    this.emit('doc');
  }
}
