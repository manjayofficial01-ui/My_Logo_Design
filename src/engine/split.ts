import { EPS, add, cross, dist, dot, len, mul, sub } from './math';
import { type ArcStroke, type BezierStroke, type LineStroke, type Stroke, arcCircle, arcParam, angleParam, strokeBBox, strokeLength } from './stroke';
import { cubicCircleRoots, cubicIntersect, cubicLineRoots, cubicPoint, cubicSplit } from './bezier';

/**
 * Computes, for every stroke, the parameters at which it must be cut so that
 * strokes only ever meet at shared endpoints. Handles line/line, line/arc and
 * arc/arc crossings, tangencies, and coincident overlaps.
 *
 * Candidate pairs come from a sweep over x-sorted bounding boxes, so dense
 * grids of short strokes stay near-linear instead of quadratic.
 */
export function computeSplits(strokes: Stroke[]): number[][] {
  const n = strokes.length;
  const splits: number[][] = Array.from({ length: n }, () => []);
  const boxes = strokes.map(strokeBBox);
  const order = strokes.map((_, i) => i).sort((a, b) => boxes[a].x - boxes[b].x);
  for (let ii = 0; ii < n; ii++) {
    const i = order[ii];
    const bi = boxes[i];
    const limit = bi.x + bi.w + EPS;
    for (let jj = ii + 1; jj < n; jj++) {
      const j = order[jj];
      const bj = boxes[j];
      if (bj.x > limit) break;
      if (bj.y + bj.h < bi.y - EPS || bj.y > bi.y + bi.h + EPS) continue;
      pairSplits(strokes[i], strokes[j], splits[i], splits[j]);
    }
  }
  return splits;
}

export function pairSplits(a: Stroke, b: Stroke, sa: number[], sb: number[]): void {
  if (a.kind === 'line') {
    if (b.kind === 'line') lineLine(a, b, sa, sb);
    else if (b.kind === 'arc') lineArc(a, b, sa, sb);
    else lineBezier(a, b, sa, sb);
  } else if (a.kind === 'arc') {
    if (b.kind === 'line') lineArc(b, a, sb, sa);
    else if (b.kind === 'arc') arcArc(a, b, sa, sb);
    else arcBezier(a, b, sa, sb);
  } else {
    if (b.kind === 'line') lineBezier(b, a, sb, sa);
    else if (b.kind === 'arc') arcBezier(b, a, sb, sa);
    else bezierBezier(a, b, sa, sb);
  }
}

const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));

/**
 * Line × cubic: cross(dir, B(t) − p) is a cubic in t, solved exactly.
 * A curve that lies on the line is an overlap and is cut at the overlap ends.
 */
function lineBezier(a: LineStroke, b: BezierStroke, sa: number[], sb: number[]): void {
  const u = sub(a.q, a.p);
  const lu = len(u);
  const uu = lu * lu;
  const tolS = EPS / lu;
  const proj = (t: number): number => {
    const x = cubicPoint(b, t);
    return ((x.x - a.p.x) * u.x + (x.y - a.p.y) * u.y) / uu;
  };
  let onLine = true;
  for (let i = 0; i <= 8 && onLine; i++) {
    const x = cubicPoint(b, i / 8);
    if (Math.abs(cross(u, sub(x, a.p))) / lu > EPS) onLine = false;
  }
  if (onLine) {
    const s0 = proj(0);
    const s1 = proj(1);
    if (Math.max(s0, s1) < 0 || Math.min(s0, s1) > 1) return;
    for (const s of [s0, s1]) if (s > tolS && s < 1 - tolS) sa.push(s);
    // Where the curve runs past an endpoint of the line, cut it there too.
    for (const target of [0, 1]) {
      if ((s0 - target) * (s1 - target) >= 0) continue;
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 80; i++) {
        const m = (lo + hi) / 2;
        if ((proj(lo) - target) * (proj(m) - target) <= 0) hi = m;
        else lo = m;
      }
      const t = (lo + hi) / 2;
      if (t > 1e-9 && t < 1 - 1e-9) sb.push(t);
    }
    return;
  }
  const { roots } = cubicLineRoots(b, u, a.p);
  for (const t of roots) {
    if (t < -1e-9 || t > 1 + 1e-9) continue;
    const s = proj(clamp01(t));
    if (s < -tolS || s > 1 + tolS) continue;
    sa.push(clamp01(s));
    sb.push(clamp01(t));
  }
}

/** Arc × cubic: |B(t) − centre|² − r² is a degree-6 polynomial, solved numerically. */
function arcBezier(a: ArcStroke, b: BezierStroke, sa: number[], sb: number[]): void {
  const circ = arcCircle(a.p, a.q, a.sweep);
  const { roots } = cubicCircleRoots(b, circ.c, circ.r);
  for (const t of roots) {
    if (t < -1e-9 || t > 1 + 1e-9) continue;
    const s = arcParam(circ, cubicPoint(b, clamp01(t)), 4 * EPS);
    if (s === null) continue;
    sa.push(s);
    sb.push(clamp01(t));
  }
}

function bezierBezier(a: BezierStroke, b: BezierStroke, sa: number[], sb: number[]): void {
  for (const [t, s] of cubicIntersect(a, b)) {
    sa.push(t);
    sb.push(s);
  }
}

function lineLine(a: LineStroke, b: LineStroke, sa: number[], sb: number[]): void {
  const u = sub(a.q, a.p);
  const v = sub(b.q, b.p);
  const w = sub(b.p, a.p);
  const lu = len(u);
  const lv = len(v);
  const tolS = EPS / lu;
  const tolT = EPS / lv;
  const denom = cross(u, v);
  if (Math.abs(denom) > EPS * lu * lv) {
    const s = cross(w, v) / denom;
    const t = cross(w, u) / denom;
    if (s >= -tolS && s <= 1 + tolS && t >= -tolT && t <= 1 + tolT) {
      sa.push(Math.min(1, Math.max(0, s)));
      sb.push(Math.min(1, Math.max(0, t)));
    }
    return;
  }
  // Parallel: only collinear overlaps matter.
  if (Math.abs(cross(w, u)) > EPS * lu) return;
  const uu = lu * lu;
  const vv = lv * lv;
  const t0 = dot(sub(b.p, a.p), u) / uu;
  const t1 = dot(sub(b.q, a.p), u) / uu;
  const lo = Math.max(0, Math.min(t0, t1));
  const hi = Math.min(1, Math.max(t0, t1));
  if (hi - lo < -tolS) return;
  sa.push(lo, hi);
  for (const k of [lo, hi]) {
    const x = add(a.p, mul(u, k));
    const tb = dot(sub(x, b.p), v) / vv;
    if (tb >= -tolT && tb <= 1 + tolT) sb.push(Math.min(1, Math.max(0, tb)));
  }
}

/**
 * Crossings closer than this (in document units) are treated as a single
 * tangency. Near a touch point the discriminant is a difference of nearly
 * equal numbers, so floating-point noise would otherwise split one touch
 * point into two vertices ~1e-5 apart and corrupt the face structure.
 */
const MIN_CHORD = 0.05;

/** Gap between a line and a circle at which a chord of MIN_CHORD would appear. */
const minGap = (r: number): number => (MIN_CHORD * MIN_CHORD) / (8 * r);

function lineArc(a: LineStroke, b: ArcStroke, sa: number[], sb: number[]): void {
  const circ = arcCircle(b.p, b.q, b.sweep);
  const u = sub(a.q, a.p);
  const f = sub(a.p, circ.c);
  const A = dot(u, u);
  const lu = Math.sqrt(A);
  const dist = Math.abs(cross(u, f)) / lu;
  if (dist > circ.r && dist - circ.r > minGap(circ.r)) return;
  const tMid = dot(sub(circ.c, a.p), u) / A;
  const half = Math.sqrt(Math.max(0, (circ.r - dist) * (circ.r + dist)));
  const tolT = EPS / lu;
  if (2 * half < MIN_CHORD) {
    if (tMid < -tolT || tMid > 1 + tolT) return;
    const s = arcParam(circ, add(a.p, mul(u, tMid)), 4 * EPS);
    if (s === null) return;
    sa.push(Math.min(1, Math.max(0, tMid)));
    sb.push(Math.min(1, Math.max(0, s)));
    return;
  }
  const dt = half / lu;
  for (const t of [tMid - dt, tMid + dt]) {
    if (t < -tolT || t > 1 + tolT) continue;
    const s = arcParam(circ, add(a.p, mul(u, t)), 4 * EPS);
    if (s === null) continue;
    sa.push(Math.min(1, Math.max(0, t)));
    sb.push(Math.min(1, Math.max(0, s)));
  }
}

function arcArc(a: ArcStroke, b: ArcStroke, sa: number[], sb: number[]): void {
  const A = arcCircle(a.p, a.q, a.sweep);
  const B = arcCircle(b.p, b.q, b.sweep);
  const d = dist(A.c, B.c);
  if (d <= EPS) {
    if (Math.abs(A.r - B.r) > EPS) return;
    // Coincident circles: cut each arc at the other's endpoints.
    for (const ang of [B.a0, B.a0 + B.sweep]) {
      const s = angleParam(A, ang);
      if (s !== null) sa.push(s);
    }
    for (const ang of [A.a0, A.a0 + A.sweep]) {
      const s = angleParam(B, ang);
      if (s !== null) sb.push(s);
    }
    return;
  }
  if (d > A.r + B.r + EPS || d < Math.abs(A.r - B.r) - EPS) return;
  const along = (d * d + A.r * A.r - B.r * B.r) / (2 * d);
  const dir = mul(sub(B.c, A.c), 1 / d);
  const base = add(A.c, mul(dir, along));
  const half = Math.sqrt(Math.max(0, (A.r - along) * (A.r + along)));
  const points = 2 * half < MIN_CHORD ? [base] : (() => {
    const nrm = { x: -dir.y, y: dir.x };
    return [add(base, mul(nrm, half)), add(base, mul(nrm, -half))];
  })();
  for (const x of points) {
    const s = arcParam(A, x, 4 * EPS);
    const t = arcParam(B, x, 4 * EPS);
    if (s === null || t === null) continue;
    sa.push(s);
    sb.push(t);
  }
}

/** Splits a stroke at the given parameters, discarding degenerate slivers. */
export function cutStroke(s: Stroke, params: number[], out: Stroke[]): void {
  const circ = s.kind === 'arc' ? arcCircle(s.p, s.q, s.sweep) : null;
  const total = strokeLength(s);
  if (total <= EPS) return;
  const ts = [0, 1, ...params].sort((a, b) => a - b);
  const uniq: number[] = [];
  for (const t of ts) {
    if (t < 0 || t > 1) continue;
    if (uniq.length === 0 || (t - uniq[uniq.length - 1]) * total > EPS) uniq.push(t);
  }
  if (uniq.length < 2) return;
  if (uniq[uniq.length - 1] < 1) uniq[uniq.length - 1] = 1;
  let rest: BezierStroke | null = s.kind === 'bezier' ? s : null;
  for (let i = 0; i + 1 < uniq.length; i++) {
    const t0 = uniq[i];
    const t1 = uniq[i + 1];
    if (s.kind === 'line') {
      out.push({
        kind: 'line',
        p: { x: s.p.x + (s.q.x - s.p.x) * t0, y: s.p.y + (s.q.y - s.p.y) * t0 },
        q: { x: s.p.x + (s.q.x - s.p.x) * t1, y: s.p.y + (s.q.y - s.p.y) * t1 },
      });
    } else if (circ && s.kind === 'arc') {
      const p = { x: circ.c.x + circ.r * Math.cos(circ.a0 + t0 * circ.sweep), y: circ.c.y + circ.r * Math.sin(circ.a0 + t0 * circ.sweep) };
      const q = { x: circ.c.x + circ.r * Math.cos(circ.a0 + t1 * circ.sweep), y: circ.c.y + circ.r * Math.sin(circ.a0 + t1 * circ.sweep) };
      out.push({ kind: 'arc', p, q, sweep: (t1 - t0) * s.sweep });
    } else if (rest) {
      // `rest` begins at t0 of the original; t1 is re-expressed in its own parameter.
      const local = t1 >= 1 ? 1 : (t1 - t0) / (1 - t0);
      if (local >= 1) {
        out.push(rest);
        rest = null;
      } else {
        const [left, right] = cubicSplit(rest, local);
        out.push({ kind: 'bezier', p: left.p, c1: left.c1, c2: left.c2, q: left.q });
        rest = { kind: 'bezier', p: right.p, c1: right.c1, c2: right.c2, q: right.q };
      }
    }
  }
}
