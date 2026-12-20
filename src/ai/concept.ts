import { type Pt, dist } from '../engine/math';
import { type GridType } from '../grids/grids';
import { GRIDS } from '../grids/grids';
import { type CellStyle, type LogoDocument, buildDocArrangement, createLayer, defaultDocument, internStyle } from '../model/document';
import { type Shape, createEllipse, createLine, createPath, createPolygon, createRect, pointInShape } from '../model/shapes';
import { STYLE_HINTS, type DesignContext } from './types';

/**
 * Turns the model's JSON into real documents. The model never addresses
 * individual cells (that would be guesswork); it describes *regions* with a
 * small condition language, and every cell is tested at its own seed point.
 * Whatever the model returns is validated and clamped, so a malformed answer
 * can never break the editor.
 */

export type Cond =
  | { circle: [number, number, number] }
  | { ring: [number, number, number, number] }
  | { rect: [number, number, number, number] }
  | { angle: [number, number, number, number] }
  | { half: [number, number, number, number, 'left' | 'right'] }
  | { shape: number }
  | { all: Cond[] }
  | { any: Cond[] }
  | { not: Cond };

export interface FillRule {
  color: string;
  when: Cond;
}

export interface ConceptSpec {
  name: string;
  rationale: string;
  background: string;
  layers: Array<{ type: GridType; density: number; rotation?: number; x?: number; y?: number }>;
  shapes: Shape[];
  fills: FillRule[];
}

const HEX = /^#[0-9a-f]{6}$/i;
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number, lo = -4000, hi = 4000): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const hex = (v: unknown, fallback: string): string => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : fallback);

/** Finds the first complete JSON object in a model reply (it may be fenced or wrapped in prose). */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  for (const candidate of [fenced?.[1] ?? '', text]) {
    const start = candidate.indexOf('{');
    if (start < 0) continue;
    let depth = 0;
    let inStr = false;
    for (let i = start; i < candidate.length; i++) {
      const ch = candidate[i];
      if (inStr) {
        if (ch === '\\') i++;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(candidate.slice(start, i + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const nums = (v: unknown, n: number): number[] | null => (Array.isArray(v) && v.length >= n ? v.slice(0, n).map((x) => num(x, 0)) : null);

function parseCond(v: unknown, depth = 0): Cond | null {
  if (!isRec(v) || depth > 4) return null;
  const c = nums(v.circle, 3);
  if (c) return { circle: c as [number, number, number] };
  const r = nums(v.ring, 4);
  if (r) return { ring: r as [number, number, number, number] };
  const b = nums(v.rect, 4);
  if (b) return { rect: b as [number, number, number, number] };
  const a = nums(v.angle, 4);
  if (a) return { angle: a as [number, number, number, number] };
  const h = nums(v.half, 4);
  if (h && (v.side === 'left' || v.side === 'right')) return { half: [...h, v.side] as [number, number, number, number, 'left' | 'right'] };
  if (Array.isArray(v.half) && v.half.length >= 5 && (v.half[4] === 'left' || v.half[4] === 'right')) {
    const hh = nums(v.half, 4)!;
    return { half: [...hh, v.half[4]] as [number, number, number, number, 'left' | 'right'] };
  }
  if (typeof v.shape === 'number') return { shape: Math.round(v.shape) };
  if (Array.isArray(v.all)) {
    const list = v.all.map((x) => parseCond(x, depth + 1)).filter((x): x is Cond => x !== null);
    return list.length ? { all: list.slice(0, 8) } : null;
  }
  if (Array.isArray(v.any)) {
    const list = v.any.map((x) => parseCond(x, depth + 1)).filter((x): x is Cond => x !== null);
    return list.length ? { any: list.slice(0, 8) } : null;
  }
  if (v.not !== undefined) {
    const inner = parseCond(v.not, depth + 1);
    return inner ? { not: inner } : null;
  }
  return null;
}

function parseShape(v: unknown): Shape | null {
  if (!isRec(v)) return null;
  const style = isRec(v.stroke) ? { color: hex(v.stroke.color, '#171717'), width: num(v.stroke.width, 0, 0, 40) } : { color: '#171717', width: 0 };
  switch (v.kind) {
    case 'line': {
      const p = nums(v.p, 2);
      const q = nums(v.q, 2);
      if (!p || !q || dist({ x: p[0], y: p[1] }, { x: q[0], y: q[1] }) < 1) return null;
      return createLine({ x: p[0], y: p[1] }, { x: q[0], y: q[1] }, style);
    }
    case 'rect': {
      const w = num(v.w, 0, 0, 4000);
      const h = num(v.h, 0, 0, 4000);
      if (w < 1 || h < 1) return null;
      return { ...createRect(num(v.x, 0), num(v.y, 0), w, h, style), rotation: num(v.rotation, 0, -360, 360) };
    }
    case 'ellipse': {
      const rx = num(v.rx, 0, 0, 2000);
      const ry = num(v.ry, rx, 0, 2000);
      if (rx < 1 || ry < 1) return null;
      return { ...createEllipse(num(v.cx, 500), num(v.cy, 500), rx, ry, style), rotation: num(v.rotation, 0, -360, 360) };
    }
    case 'polygon': {
      const r = num(v.r, 0, 0, 2000);
      if (r < 1) return null;
      return { ...createPolygon(num(v.cx, 500), num(v.cy, 500), r, num(v.sides, 6, 3, 12), num(v.rotation, -90, -360, 360), style), name: 'Polygon' };
    }
    case 'path': {
      const pts = Array.isArray(v.points) ? v.points : Array.isArray(v.anchors) ? v.anchors : null;
      if (!pts || pts.length < 2) return null;
      const anchors = pts
        .slice(0, 64)
        .map((a) => (Array.isArray(a) ? { x: num(a[0], 0), y: num(a[1], 0) } : isRec(a) && Array.isArray(a.p) ? { x: num(a.p[0], 0), y: num(a.p[1], 0) } : null))
        .filter((p): p is Pt => p !== null);
      if (anchors.length < 2) return null;
      return createPath(anchors.map((p) => ({ p, hIn: null, hOut: null })), v.closed === true, style);
    }
    default:
      return null;
  }
}

/** Validates a model reply into usable concepts; unusable ones are dropped. */
export function parseConcepts(text: string, max = 8): { concepts: ConceptSpec[]; dropped: number } {
  const root = extractJson(text);
  const list = isRec(root) ? (Array.isArray(root.concepts) ? root.concepts : Array.isArray(root.logos) ? root.logos : null) : Array.isArray(root) ? root : null;
  if (!list) return { concepts: [], dropped: 1 };
  const concepts: ConceptSpec[] = [];
  let dropped = 0;
  for (const item of list) {
    if (concepts.length >= max) break;
    if (!isRec(item) || !Array.isArray(item.layers) || !item.layers.length || !Array.isArray(item.fills) || !item.fills.length) {
      dropped++;
      continue;
    }
    const layers: ConceptSpec['layers'] = [];
    for (const l of item.layers.slice(0, 3)) {
      if (!isRec(l) || typeof l.type !== 'string' || !(l.type in GRIDS)) continue;
      const def = GRIDS[l.type as GridType];
      const layer: ConceptSpec['layers'][number] = { type: l.type as GridType, density: Math.round(num(l.density, def.def, def.min, def.max)) };
      if (typeof l.rotation === 'number') layer.rotation = num(l.rotation, 0, -180, 180);
      if (typeof l.x === 'number') layer.x = num(l.x, 0, -500, 500);
      if (typeof l.y === 'number') layer.y = num(l.y, 0, -500, 500);
      layers.push(layer);
    }
    if (!layers.length) {
      dropped++;
      continue;
    }
    const shapes = (Array.isArray(item.shapes) ? item.shapes : [])
      .slice(0, 8)
      .map(parseShape)
      .filter((s): s is Shape => s !== null);
    const fills: FillRule[] = [];
    for (const f of item.fills.slice(0, 12)) {
      if (!isRec(f)) continue;
      // A rule without any colour is meaningless; an unparseable colour falls back to ink.
      if (typeof f.color !== 'string' && typeof f.colour !== 'string') continue;
      const when = parseCond(f.when ?? f.if ?? f.inside);
      if (when) fills.push({ color: hex(f.color ?? f.colour, '#171717'), when });
    }
    if (!fills.length) {
      dropped++;
      continue;
    }
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 40) : `Concept ${concepts.length + 1}`;
    concepts.push({
      name,
      rationale: typeof item.rationale === 'string' ? item.rationale.trim().slice(0, 240) : '',
      background: hex(item.background, '#ffffff'),
      layers,
      shapes,
      fills,
    });
  }
  return { concepts, dropped };
}

// ---- evaluation -------------------------------------------------------------------

const norm = (a: number): number => ((a % 360) + 360) % 360;

/** True when point `p` satisfies the condition. */
export function matches(when: Cond, p: Pt, shapes: Shape[]): boolean {
  if ('circle' in when) return Math.hypot(p.x - when.circle[0], p.y - when.circle[1]) <= Math.abs(when.circle[2]);
  if ('ring' in when) {
    const d = Math.hypot(p.x - when.ring[0], p.y - when.ring[1]);
    const lo = Math.min(Math.abs(when.ring[2]), Math.abs(when.ring[3]));
    const hi = Math.max(Math.abs(when.ring[2]), Math.abs(when.ring[3]));
    return d >= lo && d <= hi;
  }
  if ('rect' in when) {
    const [x, y, w, h] = when.rect;
    return p.x >= Math.min(x, x + w) && p.x <= Math.max(x, x + w) && p.y >= Math.min(y, y + h) && p.y <= Math.max(y, y + h);
  }
  if ('angle' in when) {
    const [cx, cy, a1, a2] = when.angle;
    // Screen angles: 0 = right, 90 = down, measured clockwise like SVG rotation.
    const a = norm((Math.atan2(p.y - cy, p.x - cx) * 180) / Math.PI);
    const start = norm(a1);
    const sweep = norm(a2 - a1) || 360;
    return norm(a - start) <= sweep;
  }
  if ('half' in when) {
    const [x1, y1, x2, y2, side] = when.half;
    // "left"/"right" of the directed line p1→p2 as seen on screen (y down).
    const cross = (x2 - x1) * (p.y - y1) - (y2 - y1) * (p.x - x1);
    return side === 'left' ? cross < 0 : cross > 0;
  }
  if ('shape' in when) {
    const s = shapes[when.shape];
    return !!s && pointInShape(s, p);
  }
  if ('all' in when) return when.all.every((c) => matches(c, p, shapes));
  if ('any' in when) return when.any.some((c) => matches(c, p, shapes));
  if ('not' in when) return !matches(when.not, p, shapes);
  return false;
}

/** Builds the concept as an editable document: layers, shapes, then fills by rule. */
export function renderConcept(spec: ConceptSpec): LogoDocument {
  const doc = defaultDocument();
  doc.name = spec.name;
  doc.background = spec.background;
  doc.layers = spec.layers.map((l) => {
    const layer = createLayer(l.type, l.density);
    if (l.rotation !== undefined) layer.rotation = l.rotation;
    if (l.x !== undefined) layer.x = l.x;
    if (l.y !== undefined) layer.y = l.y;
    return layer;
  });
  doc.shapes = spec.shapes.map((s) => ({ ...s, id: `${s.id}-${Math.random().toString(36).slice(2, 6)}` }));
  const arr = buildDocArrangement(doc);
  const styleCache = new Map<string, CellStyle>();
  for (const f of arr.faces) {
    let color: string | null = null;
    for (const rule of spec.fills) if (matches(rule.when, f.seed, doc.shapes)) color = rule.color;
    if (!color) continue;
    let style = styleCache.get(color);
    if (!style) styleCache.set(color, (style = internStyle(color, null)));
    doc.fills[f.key] = style;
    doc.seeds[f.key] = f.seed;
  }
  return doc;
}

/** Summarises what is on the canvas for "smart context". */
export function describeDesign(doc: LogoDocument): DesignContext {
  const grids = doc.layers.map((l) => `${l.type} (${l.density}${l.rotation ? `, rotated ${Math.round(l.rotation)}°` : ''})`);
  const colours = [...new Set([...Object.values(doc.fills).map((s) => s.fill), ...doc.shapes.map((s) => s.style.color)].filter((c): c is string => !!c))];
  return { grids, colours, shapes: doc.shapes.length };
}

export { STYLE_HINTS };
