import { type Pt, rectContains } from '../engine/math';
import { buildArrangement } from '../engine/arrangement';
import { pointInFace } from '../engine/region';
import { type Stroke, lineXY } from '../engine/stroke';
import type { Arrangement } from '../engine/types';
import { ARTBOARD, GRIDS, layerStrokes } from '../grids/grids';
import type { GridType } from '../grids/grids';
import { INK, PAPER, uid } from './consts';
import {
  MAX_SIDES,
  MIN_SIDES,
  type Anchor,
  type EllipseShape,
  type LineShape,
  type PathShape,
  type PolygonShape,
  type RectShape,
  type Shape,
  type ShapeKind,
  type StrokeStyle,
  createLine,
  fitCorners,
  shapeStrokes,
} from './shapes';

export { INK, PAPER, uid };
export type { Anchor, Shape, StrokeStyle };

export const BOUNDS = { x: 0, y: 0, w: ARTBOARD, h: ARTBOARD };
export const HISTORY_LIMIT = 100;

export type Tool = 'select' | 'fill' | 'erase' | 'line' | 'rect' | 'ellipse' | 'polygon' | 'pen' | 'direct' | 'move' | 'pan';

export const TOOL_LABEL: Record<Tool, string> = {
  select: 'Select',
  fill: 'Fill',
  erase: 'Erase',
  line: 'Line',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  polygon: 'Polygon',
  pen: 'Pen',
  direct: 'Direct select',
  move: 'Move grid',
  pan: 'Pan',
};

export interface GridLayer {
  id: string;
  type: GridType;
  density: number;
  rotation: number;
  x: number;
  y: number;
  visible: boolean;
}

/**
 * Paint applied to a cell. A cell may have only a fill, only a stroke
 * (an outlined, see-through cell) or both. `width` is in artboard units.
 */
export interface CellStyle {
  fill: string | null;
  stroke: string | null;
  width: number;
}

export const DEFAULT_STYLE: CellStyle = { fill: INK, stroke: null, width: 0 };

const styleKey = (s: CellStyle): string => `${s.fill}|${s.stroke}|${s.width}`;
const styleCache = new Map<string, CellStyle>();

/** Equal styles share one object, so style migration can vote by identity. Colours are canonical (lower-case). */
export function internStyle(fill: string | null, stroke: string | null, width = 0): CellStyle {
  const f = fill ? fill.toLowerCase() : null;
  const st = stroke ? stroke.toLowerCase() : null;
  const w = st ? Math.max(0, Math.round(width * 10) / 10) : 0;
  const key = `${f}|${st}|${w}`;
  let s = styleCache.get(key);
  if (!s) styleCache.set(key, (s = { fill: f, stroke: st, width: w }));
  return s;
}

export const sameStyle = (a: CellStyle | undefined, b: CellStyle | undefined): boolean => a === b || (!!a && !!b && styleKey(a) === styleKey(b));

export const styleIsEmpty = (s: CellStyle): boolean => s.fill === null && s.stroke === null;

/** Parses a persisted style (objects from v2 files, plain colour strings from v1). */
export function parseStyle(v: unknown): CellStyle | null {
  const HEX = /^#[0-9a-f]{6}$/i;
  if (typeof v === 'string') return HEX.test(v) ? internStyle(v.toLowerCase(), null) : null;
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const fill = typeof o.fill === 'string' && HEX.test(o.fill) ? o.fill.toLowerCase() : null;
  const stroke = typeof o.stroke === 'string' && HEX.test(o.stroke) ? o.stroke.toLowerCase() : null;
  const width = typeof o.width === 'number' && Number.isFinite(o.width) ? Math.min(60, Math.max(0, o.width)) : 0;
  if (!fill && !stroke) return null;
  return internStyle(fill, stroke, width);
}

/** Everything saved with a project. Fills are keyed by face key (see Face.key). */
export interface LogoDocument {
  version: 2;
  name: string;
  background: string;
  layers: GridLayer[];
  shapes: Shape[];
  fills: Record<string, CellStyle>;
  /** Rounded corners of painted regions: face key → arrangement vertex → radius. */
  corners: Record<string, Record<string, number>>;
  seeds: Record<string, Pt>;
}

export function createLayer(type: GridType, density = GRIDS[type].def): GridLayer {
  return { id: uid(), type, density, rotation: 0, x: 0, y: 0, visible: true };
}

export function defaultDocument(): LogoDocument {
  return {
    version: 2,
    name: 'Untitled logo',
    background: PAPER,
    layers: [createLayer('square', 10)],
    shapes: [],
    fills: {},
  corners: {},
    seeds: {},
  };
}

export const cloneDoc = (doc: LogoDocument): LogoDocument => JSON.parse(JSON.stringify(doc)) as LogoDocument;

/** All construction strokes of a document: artboard edge, visible grids, visible shapes. */
export function documentStrokes(doc: LogoDocument): Stroke[] {
  const strokes: Stroke[] = [
    lineXY(0, 0, ARTBOARD, 0),
    lineXY(ARTBOARD, 0, ARTBOARD, ARTBOARD),
    lineXY(ARTBOARD, ARTBOARD, 0, ARTBOARD),
    lineXY(0, ARTBOARD, 0, 0),
  ];
  for (const layer of doc.layers) if (layer.visible) strokes.push(...layerStrokes(layer));
  for (const shape of doc.shapes) if (shape.visible) strokes.push(...shapeStrokes(shape));
  return strokes;
}

export function buildDocArrangement(doc: LogoDocument): Arrangement {
  return buildArrangement(documentStrokes(doc), BOUNDS);
}

/** Reads the stored corner radii as a lookup for the current arrangement. */
export function cornerRadiusFromDoc(doc: LogoDocument, arr: Arrangement): (vert: number, face: number) => number {
  return (vert, face) => {
    const f = arr.faces[face];
    return (f && doc.corners?.[f.key]?.[vert]) || 0;
  };
}

/** Runtime corner radii of the styled faces (face id → vertex id → radius). */
export function cornersFromDoc(doc: LogoDocument, arr: Arrangement, styles: Map<number, CellStyle>): Map<number, Map<number, number>> {
  const out = new Map<number, Map<number, number>>();
  for (const [key, radii] of Object.entries(doc.corners ?? {})) {
    const f = arr.faces.find((x) => x.key === key);
    if (!f || !styles.has(f.id)) continue;
    const m = new Map<number, number>();
    for (const v of f.loop) {
      const r = radii[arr.heFrom[v]];
      if (r > 0) m.set(arr.heFrom[v], r);
    }
    if (m.size) out.set(f.id, m);
  }
  return out;
}

/** Resolves persisted fills onto a freshly built arrangement (styles are interned so equal styles share identity). */
export function stylesFromDoc(doc: LogoDocument, arr: Arrangement): Map<number, CellStyle> {
  const styles = new Map<number, CellStyle>();
  const byKey = new Map(arr.faces.map((f) => [f.key, f]));
  const orphans: Array<{ seed: Pt; style: CellStyle }> = [];
  const intern = (s: CellStyle): CellStyle => internStyle(s.fill, s.stroke, s.width);
  for (const [key, style] of Object.entries(doc.fills)) {
    if (styleIsEmpty(style)) continue;
    const f = byKey.get(key);
    if (f) styles.set(f.id, intern(style));
    else {
      const seed = doc.seeds[key];
      if (seed) orphans.push({ seed, style: intern(style) });
    }
  }
  // Keys that no longer exist (e.g. engine changed) fall back to containment.
  for (const o of orphans) {
    const f = arr.faces.find((c) => rectContains(c.bbox, o.seed) && pointInFace(arr, c, o.seed));
    if (f) styles.set(f.id, o.style);
  }
  return styles;
}

const HEX = /^#[0-9a-f]{6}$/i;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPt = (v: unknown): v is Pt => isRecord(v) && isNum(v.x) && isNum(v.y);
const isGridType = (v: unknown): v is GridType => typeof v === 'string' && v in GRIDS;
const clampNum = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, fallback: number, lo = -1e9, hi = 1e9): number => (isNum(v) ? clampNum(v, lo, hi) : fallback);
const pt = (v: unknown, fallback: Pt): Pt => (isPt(v) ? { x: v.x, y: v.y } : fallback);

const parseStrokeStyle = (v: unknown): StrokeStyle => {
  const o = isRecord(v) ? v : {};
  return { color: typeof o.color === 'string' && HEX.test(o.color) ? o.color.toLowerCase() : INK, width: num(o.width, 2, 0, 60) };
};

const parseAnchors = (v: unknown): Anchor[] => {
  if (!Array.isArray(v)) return [];
  const out: Anchor[] = [];
  for (const a of v) {
    if (!isRecord(a) || !isPt(a.p)) continue;
    out.push({ p: { x: a.p.x, y: a.p.y }, hIn: isPt(a.hIn) ? { x: a.hIn.x, y: a.hIn.y } : null, hOut: isPt(a.hOut) ? { x: a.hOut.x, y: a.hOut.y } : null });
    if (out.length >= 2000) break;
  }
  return out;
};

/** Validates untrusted project JSON, returning null when it cannot be recovered. */
export function sanitizeDocument(input: unknown): LogoDocument | null {
  if (!isRecord(input) || (input.version !== 1 && input.version !== 2)) return null;
  const base = defaultDocument();
  const doc: LogoDocument = { ...base, fills: {}, seeds: {} };
  if (typeof input.name === 'string' && input.name.trim()) doc.name = input.name.trim().slice(0, 80);
  if (typeof input.background === 'string' && HEX.test(input.background)) doc.background = input.background.toLowerCase();

  const layers: GridLayer[] = [];
  if (Array.isArray(input.layers)) {
    for (const l of input.layers) {
      if (!isRecord(l) || !isGridType(l.type)) continue;
      const def = GRIDS[l.type];
      const layer = createLayer(l.type);
      if (isNum(l.density)) layer.density = clampNum(l.density, def.min, def.max);
      if (isNum(l.rotation)) layer.rotation = clampNum(l.rotation, -180, 180);
      if (isNum(l.x)) layer.x = clampNum(l.x, -ARTBOARD, ARTBOARD);
      if (isNum(l.y)) layer.y = clampNum(l.y, -ARTBOARD, ARTBOARD);
      if (typeof l.visible === 'boolean') layer.visible = l.visible;
      layers.push(layer);
    }
  }
  doc.layers = layers.length ? layers : base.layers;

  if (Array.isArray(input.shapes)) {
    for (let i = 0; i < input.shapes.length && i < 500; i++) {
      const s = input.shapes[i];
      if (!isRecord(s)) continue;
      const common = { id: uid(), name: typeof s.name === 'string' ? s.name.slice(0, 40) : '', style: parseStrokeStyle(s.style), visible: s.visible !== false };
      const kind = s.kind as ShapeKind;
      let shape: Shape | null = null;
      if (kind === 'line' && isPt(s.p) && isPt(s.q)) shape = { ...common, kind, name: common.name || 'Line', p: pt(s.p, { x: 0, y: 0 }), q: pt(s.q, { x: 0, y: 0 }) } satisfies LineShape;
      else if (kind === 'rect') {
        const w = num(s.w, 0, 0, ARTBOARD * 4);
        const h = num(s.h, 0, 0, ARTBOARD * 4);
        shape = { ...common, kind, name: common.name || (w === h ? 'Square' : 'Rectangle'), x: num(s.x, 0), y: num(s.y, 0), w, h, rotation: num(s.rotation, 0, -360, 360), corners: fitCorners(s.corners as number[] | undefined, 4) } satisfies RectShape;
      } else if (kind === 'ellipse') {
        const rx = num(s.rx, 0, 0, ARTBOARD * 4);
        const ry = num(s.ry, 0, 0, ARTBOARD * 4);
        shape = { ...common, kind, name: common.name || (Math.abs(rx - ry) < 1e-9 ? 'Circle' : 'Ellipse'), cx: num(s.cx, 500), cy: num(s.cy, 500), rx, ry, rotation: num(s.rotation, 0, -360, 360) } satisfies EllipseShape;
      } else if (kind === 'polygon') {
        shape = { ...common, kind, name: common.name || 'Polygon', cx: num(s.cx, 500), cy: num(s.cy, 500), r: num(s.r, 0, 0, ARTBOARD * 4), sides: Math.round(num(s.sides, 6, MIN_SIDES, MAX_SIDES)), rotation: num(s.rotation, -90, -360, 360), corners: fitCorners(s.corners as number[] | undefined, Math.round(num(s.sides, 6, MIN_SIDES, MAX_SIDES))) } satisfies PolygonShape;
      } else if (kind === 'path') {
        const anchors = parseAnchors(s.anchors);
        if (anchors.length) shape = { ...common, kind, name: common.name || 'Pen path', anchors, closed: s.closed === true } satisfies PathShape;
      }
      if (shape) doc.shapes.push(shape);
    }
  }

  if (isRecord(input.corners)) {
    for (const [key, radii] of Object.entries(input.corners)) {
      if (!isRecord(radii)) continue;
      const out: Record<string, number> = {};
      for (const [v, r] of Object.entries(radii)) if (typeof r === 'number' && r > 0 && Number.isFinite(r)) out[v] = r;
      if (Object.keys(out).length) doc.corners[key] = out;
    }
  }
  // Version 1 files kept cut lines separately and fills as plain colour strings.
  if (Array.isArray(input.lines)) {
    for (const l of input.lines) {
      if (!isRecord(l) || !isPt(l.p) || !isPt(l.q)) continue;
      doc.shapes.push(createLine({ x: l.p.x, y: l.p.y }, { x: l.q.x, y: l.q.y }, { color: '#8b919c', width: 1 }));
    }
  }

  if (isRecord(input.fills)) {
    for (const [key, value] of Object.entries(input.fills)) {
      const style = parseStyle(value);
      if (style) doc.fills[key] = style;
    }
  }
  if (isRecord(input.seeds)) {
    for (const [key, seed] of Object.entries(input.seeds)) if (isPt(seed)) doc.seeds[key] = { x: seed.x, y: seed.y };
  }
  return doc;
}

export const slugify = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'logo';
