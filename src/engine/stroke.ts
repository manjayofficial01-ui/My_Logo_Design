import { type Pt, type Rect, EPS, TAU, dist, lerp, norm } from './math';
import { cubicFlatten, cubicLen, cubicPoint } from './bezier';

/**
 * A stroke is an undirected construction line fed into the arrangement.
 * Arcs travel from `p` to `q` with a signed sweep (radians, |sweep| < 2π).
 * sweep > 0 means increasing angle, which is SVG's sweep-flag = 1.
 * Béziers carry absolute control points running from `p` to `q`.
 */
export type Stroke = LineStroke | ArcStroke | BezierStroke;

export interface LineStroke {
  kind: 'line';
  p: Pt;
  q: Pt;
}

export interface ArcStroke {
  kind: 'arc';
  p: Pt;
  q: Pt;
  sweep: number;
}

export interface BezierStroke {
  kind: 'bezier';
  p: Pt;
  c1: Pt;
  c2: Pt;
  q: Pt;
}

/** A circle described by its centre, radius, start angle and signed sweep. */
export interface Circle {
  c: Pt;
  r: number;
  a0: number;
  sweep: number;
}

export const ptXY = (x: number, y: number): Pt => ({ x, y });

export const lineXY = (x1: number, y1: number, x2: number, y2: number): Stroke => ({
  kind: 'line',
  p: { x: x1, y: y1 },
  q: { x: x2, y: y2 },
});

/** Reconstructs the circle that carries an arc from its endpoints and sweep. */
export function arcCircle(p: Pt, q: Pt, sweep: number): Circle {
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const L = Math.hypot(dx, dy);
  const half = sweep / 2;
  const sinH = Math.sin(half);
  const r = L / (2 * Math.abs(sinH));
  const off = (L / 2) * (Math.cos(half) / sinH);
  const c = { x: (p.x + q.x) / 2 - (dy / L) * off, y: (p.y + q.y) / 2 + (dx / L) * off };
  return { c, r, a0: Math.atan2(p.y - c.y, p.x - c.x), sweep };
}

export function circleAt(c: Circle, t: number): Pt {
  const a = c.a0 + t * c.sweep;
  return { x: c.c.x + c.r * Math.cos(a), y: c.c.y + c.r * Math.sin(a) };
}

/** Parameter (0..1) of an angle on an arc, or null when the angle lies outside it. */
export function angleParam(c: Circle, ang: number, tol = 0): number | null {
  let d = norm(ang - c.a0 + Math.PI) - Math.PI;
  if (c.sweep > 0) {
    if (d < -tol) d += TAU;
    else if (d < 0) d = 0;
  } else {
    if (d > tol) d -= TAU;
    else if (d > 0) d = 0;
  }
  const lo = Math.min(0, c.sweep);
  const hi = Math.max(0, c.sweep);
  if (d < lo - tol || d > hi + tol) return null;
  return Math.min(hi, Math.max(lo, d)) / c.sweep;
}

/** Parameter of a point on an arc (tolerance given as a length), or null when outside. */
export function arcParam(c: Circle, x: Pt, tolLen = EPS): number | null {
  const ang = Math.atan2(x.y - c.c.y, x.x - c.c.x);
  return angleParam(c, ang, tolLen / c.r);
}

export function strokeLength(s: Stroke): number {
  if (s.kind === 'line') return Math.hypot(s.q.x - s.p.x, s.q.y - s.p.y);
  if (s.kind === 'bezier') return cubicLen(s);
  return Math.abs(s.sweep) * arcCircle(s.p, s.q, s.sweep).r;
}

export function strokePoint(s: Stroke, t: number): Pt {
  if (s.kind === 'line') return lerp(s.p, s.q, t);
  if (s.kind === 'bezier') return cubicPoint(s, t);
  return circleAt(arcCircle(s.p, s.q, s.sweep), t);
}

/** Tight bounding box, including where arcs bulge past their endpoints. */
export function strokeBBox(s: Stroke): Rect {
  let x0 = Math.min(s.p.x, s.q.x);
  let y0 = Math.min(s.p.y, s.q.y);
  let x1 = Math.max(s.p.x, s.q.x);
  let y1 = Math.max(s.p.y, s.q.y);
  if (s.kind === 'arc') {
    const c = arcCircle(s.p, s.q, s.sweep);
    for (let k = 0; k < 4; k++) {
      const ang = (k * Math.PI) / 2;
      if (angleParam(c, ang) === null) continue;
      const x = c.c.x + c.r * Math.cos(ang);
      const y = c.c.y + c.r * Math.sin(ang);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  } else if (s.kind === 'bezier') {
    x0 = Math.min(x0, s.c1.x, s.c2.x);
    y0 = Math.min(y0, s.c1.y, s.c2.y);
    x1 = Math.max(x1, s.c1.x, s.c2.x);
    y1 = Math.max(y1, s.c1.y, s.c2.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Distance from a point to the stroke (Béziers are flattened; used for hit-testing and seeds). */
export function strokeDistance(s: Stroke, x: Pt): number {
  if (s.kind === 'line') return segmentDistance(s.p, s.q, x);
  if (s.kind === 'arc') {
    const c = arcCircle(s.p, s.q, s.sweep);
    const ang = Math.atan2(x.y - c.c.y, x.x - c.c.x);
    const t = angleParam(c, ang);
    if (t !== null) return Math.abs(dist(x, c.c) - c.r);
    return Math.min(dist(x, s.p), dist(x, s.q));
  }
  const pts = cubicFlatten(s, 16);
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) best = Math.min(best, segmentDistance(pts[i], pts[i + 1], x));
  return best;
}

export function segmentDistance(a: Pt, b: Pt, x: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.min(1, Math.max(0, ((x.x - a.x) * dx + (x.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(x.x - (a.x + dx * t), x.y - (a.y + dy * t));
}

/** A full circle expressed as two semicircular strokes (strokes need distinct endpoints). */
export function circleStrokes(c: Pt, r: number): Stroke[] {
  const a = { x: c.x - r, y: c.y };
  const b = { x: c.x + r, y: c.y };
  return [
    { kind: 'arc', p: a, q: b, sweep: Math.PI },
    { kind: 'arc', p: b, q: a, sweep: Math.PI },
  ];
}

/** Clips an infinite line (point + direction) to a rectangle (Liang–Barsky). */
export function clipLine(p: Pt, dir: Pt, box: Rect): Stroke | null {
  let t0 = -Infinity;
  let t1 = Infinity;
  const axes: Array<[number, number, number, number]> = [
    [p.x, dir.x, box.x, box.x + box.w],
    [p.y, dir.y, box.y, box.y + box.h],
  ];
  for (const [o, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-12) {
      if (o < lo || o > hi) return null;
      continue;
    }
    let a = (lo - o) / d;
    let b = (hi - o) / d;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  return lineXY(p.x + dir.x * t0, p.y + dir.y * t0, p.x + dir.x * t1, p.y + dir.y * t1);
}

export function transformStroke(s: Stroke, fn: (p: Pt) => Pt): Stroke {
  if (s.kind === 'bezier') return { kind: 'bezier', p: fn(s.p), c1: fn(s.c1), c2: fn(s.c2), q: fn(s.q) };
  return { ...s, p: fn(s.p), q: fn(s.q) };
}
