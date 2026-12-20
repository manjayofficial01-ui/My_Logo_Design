import { type Pt, dist } from './math';
import { type Seg, simplifySegments } from './region';
import { LINE, type Arrangement } from './types';

/**
 * Rounded corners for the filled regions of an arrangement. A corner is the
 * meeting point of two straight boundary edges; rounding replaces it by a
 * cubic whose control points pull two thirds towards the corner point.
 */

/** Radius stored for `vert` on face `face` (0 = sharp). */
export type CornerRadius = (vert: number, face: number) => number;
/** Whether two touching faces belong to the same painted region. */
type SameRegion = (a: number, b: number) => boolean;

export interface CornerSpot {
  vert: number;
  face: number;
  p: Pt;
  /** Current radius. */
  r: number;
  /** Largest radius this corner can take; 0 when the corner cannot be rounded. */
  max: number;
}

const towards = (from: Pt, to: Pt, d: number): Pt => {
  const l = dist(from, to);
  return l < 1e-9 ? { x: from.x, y: from.y } : { x: from.x + ((to.x - from.x) * d) / l, y: from.y + ((to.y - from.y) * d) / l };
};

/**
 * The corner where half-edge `hin` arrives and `hout` leaves. It can only be
 * rounded when both edges are straight, the corner is a real bend, and the
 * faces across both edges lie outside the region — so a corner in the middle
 * of a region never gets cut.
 */
export function cornerSpot(a: Arrangement, hin: number, hout: number, radiusOf: CornerRadius, same: SameRegion): CornerSpot | null {
  if (a.heKind[hin] !== LINE || a.heKind[hout] !== LINE) return null;
  const v = a.heTo[hin];
  const f = a.faceOf[hin];
  const p = a.verts[a.heFrom[hin]];
  const c = a.verts[v];
  const q = a.verts[a.heTo[hout]];
  const n1 = a.faceOf[hin ^ 1];
  const n2 = a.faceOf[hout ^ 1];
  if (f < 0 || (n1 >= 0 && same(f, n1)) || (n2 >= 0 && same(f, n2))) return null;
  // Collinear edges: a point along a straight border, not a corner.
  const ux = c.x - p.x;
  const uy = c.y - p.y;
  const wx = q.x - c.x;
  const wy = q.y - c.y;
  if (Math.abs(ux * wy - uy * wx) < 1e-6 * (Math.hypot(ux, uy) || 1) * (Math.hypot(wx, wy) || 1)) return null;
  const max = Math.min(dist(p, c), dist(c, q)) / 2;
  return { vert: v, face: f, p: c, r: Math.min(Math.max(radiusOf(v, f), 0), max), max };
}

/** Every roundable corner of a closed loop of half-edges. */
export function loopCorners(a: Arrangement, loop: number[], radiusOf: CornerRadius, same: SameRegion): CornerSpot[] {
  const out: CornerSpot[] = [];
  for (let i = 0; i < loop.length; i++) {
    const s = cornerSpot(a, loop[i], loop[(i + 1) % loop.length], radiusOf, same);
    if (s) out.push(s);
  }
  return out;
}

/** The loop as geometry with its corners rounded. */
export function roundedLoop(a: Arrangement, loop: number[], radiusOf: CornerRadius, same: SameRegion): Seg[] {
  const n = loop.length;
  const starts: Pt[] = [];
  const ends: Pt[] = [];
  const corners: Array<CornerSpot | null> = [];
  for (let i = 0; i < n; i++) {
    const h = loop[i];
    const p = a.verts[a.heFrom[h]];
    const q = a.verts[a.heTo[h]];
    const before: CornerSpot | null = cornerSpot(a, loop[(i + n - 1) % n], h, radiusOf, same);
    const after: CornerSpot | null = cornerSpot(a, h, loop[(i + 1) % n], radiusOf, same);
    starts[i] = before && before.r > 1e-6 ? towards(p, q, before.r) : p;
    ends[i] = after && after.r > 1e-6 ? towards(q, p, after.r) : q;
    corners.push(after);
  }
  const out: Seg[] = [];
  for (let i = 0; i < n; i++) {
    if (dist(starts[i], ends[i]) > 1e-9) out.push({ kind: LINE, p: starts[i], q: ends[i], sweep: 0, c1: null, c2: null });
    const c = corners[i];
    if (c && c.r > 1e-6) {
      const k = (2 / 3) * c.r;
      out.push({ kind: 2, p: ends[i], c1: towards(ends[i], c.p, k), c2: towards(starts[(i + 1) % n], c.p, k), q: starts[(i + 1) % n], sweep: 0 });
    }
  }
  return out;
}

/**
 * Faces of the painted region that `start` belongs to: faces joined across an
 * edge while carrying the same style.
 */
export function regionFaces(a: Arrangement, start: number, same: SameRegion): number[] {
  const seen = new Set<number>([start]);
  const queue = [start];
  const out: number[] = [];
  while (queue.length) {
    const f = queue.pop()!;
    out.push(f);
    for (const h of a.faces[f].loop) {
      const g = a.faceOf[h ^ 1];
      if (g >= 0 && !seen.has(g) && same(f, g)) {
        seen.add(g);
        queue.push(g);
      }
    }
  }
  return out;
}

/** Roundable corners of a region, one entry per vertex. */
export function regionCorners(a: Arrangement, faces: number[], radiusOf: CornerRadius, same: SameRegion): CornerSpot[] {
  const out = new Map<number, CornerSpot>();
  for (const f of faces) {
    for (const s of loopCorners(a, a.faces[f].loop, radiusOf, same)) if (!out.has(s.vert)) out.set(s.vert, s);
  }
  return [...out.values()];
}

/** Export-grade loop: rounded, then simplified like any other traced loop. */
export const cleanRoundedLoop = (a: Arrangement, loop: number[], radiusOf: CornerRadius, same: SameRegion): Seg[] =>
  simplifySegments(roundedLoop(a, loop, radiusOf, same));
