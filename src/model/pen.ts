import { type Pt, dist } from '../engine/math';
import { cubicPoint, cubicSplit } from '../engine/bezier';
import { type Anchor, type PathShape, isStraight, pathSegments, segmentCubic } from './shapes';

/** Anchor and handle editing for pen paths (pure functions over the path's data). */

export interface PathHit {
  seg: number;
  t: number;
  dist: number;
}

/** Closest point on the path to `p`: segment index, parameter and distance. */
export function nearestOnPath(path: PathShape, p: Pt): PathHit | null {
  const segs = pathSegments(path);
  let best: PathHit | null = null;
  const N = 24;
  for (let i = 0; i < segs.length; i++) {
    const c = segs[i];
    let prev = c.p;
    for (let k = 1; k <= N; k++) {
      const t = k / N;
      const x = cubicPoint(c, t);
      // Distance to the chord [prev, x] gives a better estimate than the samples alone.
      const dx = x.x - prev.x;
      const dy = x.y - prev.y;
      const l2 = dx * dx + dy * dy;
      const u = l2 > 0 ? Math.min(1, Math.max(0, ((p.x - prev.x) * dx + (p.y - prev.y) * dy) / l2)) : 0;
      const d = Math.hypot(p.x - (prev.x + dx * u), p.y - (prev.y + dy * u));
      if (!best || d < best.dist) best = { seg: i, t: (k - 1 + u) / N, dist: d };
      prev = x;
    }
  }
  return best;
}

/** Index of the anchor within `tol` of `p`, or -1. */
export function anchorAt(path: PathShape, p: Pt, tol: number): number {
  let best = -1;
  let bestD = tol;
  path.anchors.forEach((a, i) => {
    const d = dist(a.p, p);
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Handle knob (`in` or `out`) within `tol` of `p`. */
export function handleAt(path: PathShape, p: Pt, tol: number): { anchor: number; side: 'in' | 'out' } | null {
  let best: { anchor: number; side: 'in' | 'out' } | null = null;
  let bestD = tol;
  path.anchors.forEach((a, i) => {
    if (a.hIn) {
      const d = dist(a.hIn, p);
      if (d <= bestD) {
        bestD = d;
        best = { anchor: i, side: 'in' };
      }
    }
    if (a.hOut) {
      const d = dist(a.hOut, p);
      if (d <= bestD) {
        bestD = d;
        best = { anchor: i, side: 'out' };
      }
    }
  });
  return best;
}

/** Splits segment `seg` at `t`; the new anchor keeps the curve shape. Returns the new anchor index. */
export function insertAnchor(path: PathShape, seg: number, t: number): number {
  const segs = pathSegments(path);
  if (seg < 0 || seg >= segs.length) return -1;
  const c = segs[seg];
  if (isStraight(c)) {
    // Control points sit on the anchors, so the cubic parameter is not linear: interpolate the chord.
    const p = { x: c.p.x + (c.q.x - c.p.x) * t, y: c.p.y + (c.q.y - c.p.y) * t };
    path.anchors.splice(seg + 1, 0, { p, hIn: null, hOut: null });
    return seg + 1;
  }
  const [l, r] = cubicSplit(c, t);
  const near = (a: Pt, b: Pt) => dist(a, b) < 1e-9;
  path.anchors.splice(seg + 1, 0, { p: l.q, hIn: near(l.c2, l.q) ? null : l.c2, hOut: near(r.c1, l.q) ? null : r.c1 });
  return seg + 1;
}

/** Removes an anchor; its neighbours are joined by their existing handles. */
export function removeAnchor(path: PathShape, i: number): void {
  if (i < 0 || i >= path.anchors.length) return;
  path.anchors.splice(i, 1);
}

/** Anchor type as Illustrator shows it: smooth (mirrored handles) or corner. */
export function isSmooth(a: Anchor): boolean {
  if (!a.hIn || !a.hOut) return false;
  const ux = a.hOut.x - a.p.x;
  const uy = a.hOut.y - a.p.y;
  const vx = a.hIn.x - a.p.x;
  const vy = a.hIn.y - a.p.y;
  const lu = Math.hypot(ux, uy);
  const lv = Math.hypot(vx, vy);
  if (lu < 1e-9 || lv < 1e-9) return false;
  // Opposite directions within a small angle tolerance.
  return (ux * vx + uy * vy) / (lu * lv) < -0.9999;
}

/** Mirrors the `out` handle through the anchor onto `in` (optionally only in direction). */
export function mirrorHandle(a: Anchor, from: 'in' | 'out', keepLength = true): void {
  const src = from === 'in' ? a.hIn : a.hOut;
  if (!src) return;
  const other = from === 'in' ? 'hOut' : 'hIn';
  const dst = a[other];
  const lenSrc = dist(src, a.p);
  const len = keepLength || !dst ? lenSrc : dist(dst, a.p);
  const ux = (a.p.x - src.x) / (lenSrc || 1);
  const uy = (a.p.y - src.y) / (lenSrc || 1);
  a[other] = { x: a.p.x + ux * len, y: a.p.y + uy * len };
}

export function convertToCorner(a: Anchor): void {
  a.hIn = null;
  a.hOut = null;
}

/** Pulls out symmetric handles in direction (dx, dy) (Alt-drag on a corner anchor). */
export function pullHandles(a: Anchor, dx: number, dy: number): void {
  a.hOut = { x: a.p.x + dx, y: a.p.y + dy };
  a.hIn = { x: a.p.x - dx, y: a.p.y - dy };
}

/** Snaps an angle (radians) to multiples of 45° when `constrain` is set. */
export function constrainAngle(dx: number, dy: number): { x: number; y: number } {
  const len = Math.hypot(dx, dy);
  if (len < 1e-12) return { x: dx, y: dy };
  const step = Math.PI / 4;
  const a = Math.atan2(dy, dx);
  const snapped = Math.round(a / step) * step;
  return { x: Math.cos(snapped) * len, y: Math.sin(snapped) * len };
}

export { segmentCubic };
