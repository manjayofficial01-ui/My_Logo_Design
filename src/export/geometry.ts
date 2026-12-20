import { cornerRadiusFromDoc } from '../model/document';
import { type Pt, type Rect, rectContains } from '../engine/math';
import { type Cubic, arcToCubics, cubicPoint, cubicPower, cubicSplit } from '../engine/bezier';
import { type Stroke, arcCircle, clipLine } from '../engine/stroke';
import { polyRoots } from '../engine/poly';
import type { Arrangement } from '../engine/types';
import { ARC, BEZIER, LINE } from '../engine/types';
import { type Seg, colorLoops, edgeSegments, loopSegments, openSegmentsPath, segmentsPath } from '../engine/region';
import { ARTBOARD } from '../grids/grids';
import { type CellStyle, type LogoDocument } from '../model/document';
import { shapeStrokes } from '../model/shapes';

/**
 * Format-neutral description of a logo, shared by every vector writer:
 * merged fills (even-odd compound loops), per-cell outline groups, custom
 * shape outlines, and optionally the construction grid clipped to the artboard.
 */
export interface ExportPaths {
  fills: Array<{ color: string; loops: Seg[][] }>;
  strokes: Array<{ color: string; width: number; loops: Seg[][] }>;
  shapes: Array<{ color: string; width: number; segs: Seg[] }>;
  grid: Seg[];
}

export interface ExportOptions {
  /** Include the artboard background colour (otherwise transparent). */
  background: boolean;
  /** Include the construction grid as thin guide lines. */
  grid: boolean;
}

export const GRID_COLOR = '#9CA3AF';
const BOUNDS: Rect = { x: 0, y: 0, w: ARTBOARD, h: ARTBOARD };

export function strokesToSegs(strokes: Stroke[]): Seg[] {
  return strokes.map((s): Seg => {
    if (s.kind === 'bezier') return { kind: BEZIER, p: s.p, q: s.q, sweep: 0, c1: s.c1, c2: s.c2 };
    return { kind: s.kind === 'arc' ? ARC : LINE, p: s.p, q: s.q, sweep: s.kind === 'arc' ? s.sweep : 0, c1: null, c2: null };
  });
}

export function collectExport(doc: LogoDocument, arr: Arrangement, styles: Map<number, CellStyle>, opts: { grid: boolean }): ExportPaths {
  const fillGroups = new Map<string, number[]>();
  const strokeGroups = new Map<string, { color: string; width: number; ids: number[] }>();
  for (const [id, s] of styles) {
    if (s.fill) {
      const list = fillGroups.get(s.fill);
      if (list) list.push(id);
      else fillGroups.set(s.fill, [id]);
    }
    if (s.stroke) {
      const key = `${s.stroke}|${s.width}`;
      const g = strokeGroups.get(key);
      if (g) g.ids.push(id);
      else strokeGroups.set(key, { color: s.stroke, width: s.width, ids: [id] });
    }
  }
  // Rounded corners live on the painted regions, so they apply to the merged fill paths.
  const round = { radiusOf: cornerRadiusFromDoc(doc, arr), same: (x: number, y: number) => styles.has(x) && styles.get(x) === styles.get(y) };
  const fills = [...fillGroups]
    .map(([color, ids]) => ({ color, loops: colorLoops(arr, new Set(ids), round) }))
    .filter((g) => g.loops.length);
  // Cell outlines stay per cell (what the editor shows), including the outlines of nested islands.
  const strokes = [...strokeGroups.values()]
    .map((g) => ({ color: g.color, width: g.width, loops: g.ids.flatMap((id) => [id, ...arr.faces[id].holes].map((f) => loopSegments(arr, arr.faces[f].loop))) }))
    .filter((g) => g.loops.length);
  const shapes = doc.shapes
    .filter((s) => s.visible && s.style.width > 0)
    .map((s) => ({ color: s.style.color.toLowerCase(), width: s.style.width, segs: strokesToSegs(shapeStrokes(s)) }))
    .filter((s) => s.segs.length);
  return { fills, strokes, shapes, grid: opts.grid ? clipSegsToRect(edgeSegments(arr), BOUNDS) : [] };
}

/** Path data for a closed compound (even-odd) set of loops. */
export const compoundPath = (loops: Seg[][]): string => loops.map((l) => segmentsPath(l)).join('');

/** Path data for an open chain of segments. */
export const chainPath = (segs: Seg[]): string => (segs.length ? openSegmentsPath(segs) : '');

const hullLength = (c: Cubic): number =>
  Math.hypot(c.c1.x - c.p.x, c.c1.y - c.p.y) + Math.hypot(c.c2.x - c.c1.x, c.c2.y - c.c1.y) + Math.hypot(c.q.x - c.c2.x, c.q.y - c.c2.y);

/** Parameters where a curve meets `value` along one axis (roots of the x(t) or y(t) polynomial). */
function axisRoots(c: Cubic, axis: 'x' | 'y', value: number): number[] {
  const p = cubicPower(c)[axis];
  return polyRoots([p[0] - value, p[1], p[2], p[3]], 0, 1).roots.filter((t) => t > 0 && t < 1);
}

/** Clips segments to a rectangle: lines exactly, curves by splitting where they cross each border. */
export function clipSegsToRect(segs: Seg[], box: Rect): Seg[] {
  const out: Seg[] = [];
  const inside = (p: Pt) => rectContains(box, p, 1e-9);
  for (const s of segs) {
    if (s.kind === LINE) {
      const c = clipLine(s.p, { x: s.q.x - s.p.x, y: s.q.y - s.p.y }, box);
      if (c && c.kind === 'line') out.push({ kind: LINE, p: c.p, q: c.q, sweep: 0, c1: null, c2: null });
      continue;
    }
    const cubics = s.kind === BEZIER ? [{ p: s.p, c1: s.c1!, c2: s.c2!, q: s.q }] : arcToCubics(arcCircle(s.p, s.q, s.sweep));
    for (const c of cubics) {
      const ts = new Set<number>([0, 1]);
      for (const t of [...axisRoots(c, 'x', box.x), ...axisRoots(c, 'x', box.x + box.w), ...axisRoots(c, 'y', box.y), ...axisRoots(c, 'y', box.y + box.h)]) ts.add(t);
      const params = [...ts].sort((a, b) => a - b);
      let rest = c;
      for (let i = 0; i + 1 < params.length; i++) {
        const t0 = params[i];
        const t1 = params[i + 1];
        const local = t1 >= 1 ? 1 : (t1 - t0) / (1 - t0);
        const [left, right] = local >= 1 ? [rest, rest] : cubicSplit(rest, local);
        if (inside(cubicPoint(left, 0.5)) && hullLength(left) > 1e-6) out.push({ kind: BEZIER, p: left.p, c1: left.c1, c2: left.c2, q: left.q, sweep: 0 });
        rest = right;
      }
    }
  }
  return out;
}
