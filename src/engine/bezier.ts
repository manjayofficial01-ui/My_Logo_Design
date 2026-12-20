import { type Pt } from './math';
import { type Circle } from './stroke';
import { polyMul, polyRoots } from './poly';

/**
 * A cubic Bézier segment in absolute control-point form: p → c1 → c2 → q.
 * Unlike the stroke type, control points here always run from p to q.
 */
export interface Cubic {
  p: Pt;
  c1: Pt;
  c2: Pt;
  q: Pt;
}

export const cubicPoint = (b: Cubic, t: number): Pt => {
  const m = 1 - t;
  const a = m * m * m;
  const k = 3 * m * m * t;
  const l = 3 * m * t * t;
  const r = t * t * t;
  return {
    x: a * b.p.x + k * b.c1.x + l * b.c2.x + r * b.q.x,
    y: a * b.p.y + k * b.c1.y + l * b.c2.y + r * b.q.y,
  };
};

/** First and second derivative at t. */
export function cubicDeriv(b: Cubic, t: number): { d1: Pt; d2: Pt } {
  const m = 1 - t;
  return {
    d1: {
      x: 3 * (m * m * (b.c1.x - b.p.x) + 2 * m * t * (b.c2.x - b.c1.x) + t * t * (b.q.x - b.c2.x)),
      y: 3 * (m * m * (b.c1.y - b.p.y) + 2 * m * t * (b.c2.y - b.c1.y) + t * t * (b.q.y - b.c2.y)),
    },
    d2: {
      x: 6 * (m * (b.c2.x - 2 * b.c1.x + b.p.x) + t * (b.q.x - 2 * b.c2.x + b.c1.x)),
      y: 6 * (m * (b.c2.y - 2 * b.c1.y + b.p.y) + t * (b.q.y - 2 * b.c2.y + b.c1.y)),
    },
  };
}

/** de Casteljau split at t. */
export function cubicSplit(b: Cubic, t: number): [Cubic, Cubic] {
  const m = 1 - t;
  const p01 = { x: m * b.p.x + t * b.c1.x, y: m * b.p.y + t * b.c1.y };
  const p12 = { x: m * b.c1.x + t * b.c2.x, y: m * b.c1.y + t * b.c2.y };
  const p23 = { x: m * b.c2.x + t * b.q.x, y: m * b.c2.y + t * b.q.y };
  const p012 = { x: m * p01.x + t * p12.x, y: m * p01.y + t * p12.y };
  const p123 = { x: m * p12.x + t * p23.x, y: m * p12.y + t * p23.y };
  const mid = { x: m * p012.x + t * p123.x, y: m * p012.y + t * p123.y };
  return [
    { p: { ...b.p }, c1: p01, c2: p012, q: mid },
    { p: mid, c1: p123, c2: p23, q: { ...b.q } },
  ];
}

/** Power-basis coefficients (low → high) of x(t) and y(t). */
export function cubicPower(b: Cubic): { x: number[]; y: number[] } {
  const conv = (p0: number, p1: number, p2: number, p3: number) => [
    p0,
    3 * (p1 - p0),
    3 * (p0 - 2 * p1 + p2),
    -p0 + 3 * p1 - 3 * p2 + p3,
  ];
  return { x: conv(b.p.x, b.c1.x, b.c2.x, b.q.x), y: conv(b.p.y, b.c1.y, b.c2.y, b.q.y) };
}

/** Signed area contribution ½∫ p × p' dt — exact for the cubic (4-point Gauss–Legendre). */
const GL_X = [-0.8611363115940526, -0.3399810435848563, 0.3399810435848563, 0.8611363115940526];
const GL_W = [0.3478548451374538, 0.6521451548625461, 0.6521451548625461, 0.3478548451374538];

export function cubicArea(b: Cubic): number {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const t = (GL_X[i] + 1) / 2;
    const pt = cubicPoint(b, t);
    const d = cubicDeriv(b, t).d1;
    a += GL_W[i] * 0.5 * (pt.x * d.y - pt.y * d.x);
  }
  return a / 2;
}

/** Control-point hull bounding box (conservative, which is all pruning needs). */
export function cubicBBox(b: Cubic): { x: number; y: number; w: number; h: number } {
  const x0 = Math.min(b.p.x, b.c1.x, b.c2.x, b.q.x);
  const y0 = Math.min(b.p.y, b.c1.y, b.c2.y, b.q.y);
  const x1 = Math.max(b.p.x, b.c1.x, b.c2.x, b.q.x);
  const y1 = Math.max(b.p.y, b.c1.y, b.c2.y, b.q.y);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const TINY = 1e-12;

/** Unit tangent at t, or null at a cusp where the velocity vanishes. */
export function cubicTangent(b: Cubic, t: number): Pt | null {
  const d = cubicDeriv(b, t).d1;
  const l = Math.hypot(d.x, d.y);
  return l > TINY ? { x: d.x / l, y: d.y / l } : null;
}

/**
 * Intersections of two cubic Béziers as pairs (t on A, s on B).
 *
 * Recursively subdivides whichever curve is larger while their control hulls
 * overlap, until the pieces are either smaller than `tol` or within `tol` of
 * each other along their whole length (which is what a tangency looks like
 * up close), then polishes with Newton steps. Hits that end up within
 * MERGE of each other in both parameters are one intersection.
 */
export function cubicIntersect(A: Cubic, B: Cubic, tol = 1e-7): Array<[number, number]> {
  if (sameCubic(A, B)) return [];
  interface Piece {
    c: Cubic;
    t0: number;
    t1: number;
  }
  const stack: Piece[][] = [[{ c: A, t0: 0, t1: 1 }, { c: B, t0: 0, t1: 1 }]];
  const found: Array<[number, number]> = [];
  let guard = 0;
  while (stack.length) {
    if (++guard > 200000) break;
    const [pa, pb] = stack.pop()!;
    const ba = cubicBBox(pa.c);
    const bb = cubicBBox(pb.c);
    if (ba.x > bb.x + bb.w + tol || bb.x > ba.x + ba.w + tol) continue;
    if (ba.y > bb.y + bb.h + tol || bb.y > ba.y + ba.h + tol) continue;
    const da = Math.max(ba.w, ba.h);
    const db = Math.max(bb.w, bb.h);
    if (Math.max(da, db) <= tol || hug(pa.c, pb.c, tol)) {
      found.push([(pa.t0 + pa.t1) / 2, (pb.t0 + pb.t1) / 2]);
      continue;
    }
    const sub = (pc: Piece): [Piece, Piece] => {
      const m = (pc.t0 + pc.t1) / 2;
      const [l, r] = cubicSplit(pc.c, 0.5);
      return [{ c: l, t0: pc.t0, t1: m }, { c: r, t0: m, t1: pc.t1 }];
    };
    if (da >= db) {
      const [l, r] = sub(pa);
      stack.push([l, pb], [r, pb]);
    } else {
      const [l, r] = sub(pb);
      stack.push([pa, l], [pa, r]);
    }
  }
  found.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  // Cluster hits that are the same point to within MERGE, keeping the closest pair.
  const out: Array<[number, number]> = [];
  const gap = (t: number, s: number): number => {
    const a = cubicPoint(A, t);
    const b = cubicPoint(B, s);
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  for (const f of found) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - f[0]) < MERGE && Math.abs(last[1] - f[1]) < MERGE) {
      if (gap(f[0], f[1]) < gap(last[0], last[1])) out[out.length - 1] = f;
      continue;
    }
    out.push([f[0], f[1]]);
  }
  return out.map(([t, s]) => polish(A, B, t, s));
}

const MERGE = 1e-4;

/** True when two curve pieces lie within `tol` of each other everywhere (sampled). */
function hug(a: Cubic, b: Cubic, tol: number): boolean {
  const sa = Array.from({ length: 7 }, (_, i) => cubicPoint(a, i / 6));
  const sb = Array.from({ length: 7 }, (_, i) => cubicPoint(b, i / 6));
  const d = (x: Pt, y: Pt) => Math.hypot(x.x - y.x, x.y - y.y);
  const dist = (p: Pt, poly: Pt[]): number => {
    let best = Infinity;
    for (let i = 0; i + 1 < poly.length; i++) {
      const ux = poly[i + 1].x - poly[i].x;
      const uy = poly[i + 1].y - poly[i].y;
      const l2 = ux * ux + uy * uy;
      const t = l2 > 0 ? Math.min(1, Math.max(0, ((p.x - poly[i].x) * ux + (p.y - poly[i].y) * uy) / l2)) : 0;
      best = Math.min(best, d(p, { x: poly[i].x + ux * t, y: poly[i].y + uy * t }));
    }
    return best;
  };
  for (const p of sa) if (dist(p, sb) > tol) return false;
  for (const p of sb) if (dist(p, sa) > tol) return false;
  return true;
}

function sameCubic(A: Cubic, B: Cubic): boolean {
  const near = (p: Pt, q: Pt) => Math.abs(p.x - q.x) < 1e-9 && Math.abs(p.y - q.y) < 1e-9;
  return (
    (near(A.p, B.p) && near(A.c1, B.c1) && near(A.c2, B.c2) && near(A.q, B.q)) ||
    (near(A.p, B.q) && near(A.c1, B.c2) && near(A.c2, B.c1) && near(A.q, B.p))
  );
}

function polish(A: Cubic, B: Cubic, t: number, s: number): [number, number] {
  const residual = (t: number, s: number): number => {
    const a = cubicPoint(A, t);
    const b = cubicPoint(B, s);
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  let best: [number, number] = [t, s];
  let bestR = residual(t, s);
  for (let i = 0; i < 14 && bestR > 1e-10; i++) {
    const a = cubicPoint(A, t);
    const b = cubicPoint(B, s);
    const da = cubicDeriv(A, t).d1;
    const db = cubicDeriv(B, s).d1;
    const det = -da.x * db.y + db.x * da.y;
    if (Math.abs(det) < 1e-14) break;
    const fx = a.x - b.x;
    const fy = a.y - b.y;
    const nt = Math.min(1, Math.max(0, t - (-fx * -db.y + db.x * -fy) / det));
    const ns = Math.min(1, Math.max(0, s - (da.x * -fy - fx * da.y) / det));
    if (!Number.isFinite(nt) || !Number.isFinite(ns)) break;
    const r = residual(nt, ns);
    // Near a tangency the system is ill-conditioned; keep the subdivision answer instead.
    if (!(r < bestR)) break;
    t = nt;
    s = ns;
    bestR = r;
    best = [t, s];
  }
  return best;
}

/**
 * Cubic Béziers approximating a circle's arc (from `a0` over `sweep`).
 * Pieces are at most 90°, where the standard k = 4/3·tan(θ/4) construction
 * is accurate to ~0.027% of the radius.
 */
export function arcToCubics(circ: Circle): Cubic[] {
  const { c, r, a0 } = circ;
  const sweep = circ.sweep;
  if (Math.abs(sweep) < 1e-12) return [];
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
  const step = sweep / n;
  const k = (4 / 3) * Math.tan(step / 4) * r;
  const dirn = Math.sign(step);
  const out: Cubic[] = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + i * step;
    const b = a + step;
    const p = { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
    const q = { x: c.x + r * Math.cos(b), y: c.y + r * Math.sin(b) };
    out.push({
      p,
      c1: { x: p.x - dirn * k * Math.sin(a), y: p.y + dirn * k * Math.cos(a) },
      c2: { x: q.x + dirn * k * Math.sin(b), y: q.y - dirn * k * Math.cos(b) },
      q,
    });
  }
  return out;
}

/** Four quarter-pieces of an (optionally rotated) ellipse. */
export function ellipseToCubics(cx: number, cy: number, rx: number, ry: number, rotation = 0): Cubic[] {
  const k = 0.5522847498307936;
  const cs = Math.cos(rotation);
  const sn = Math.sin(rotation);
  const at = (x: number, y: number): Pt => ({ x: cx + x * cs - y * sn, y: cy + x * sn + y * cs });
  const out: Cubic[] = [];
  // Start at the rightmost point and travel through the top (negative y) clockwise.
  const quarters: Array<[Pt, Pt, Pt, Pt]> = [
    [{ x: rx, y: 0 }, { x: rx, y: -k * ry }, { x: k * rx, y: -ry }, { x: 0, y: -ry }],
    [{ x: 0, y: -ry }, { x: -k * rx, y: -ry }, { x: -rx, y: -k * ry }, { x: -rx, y: 0 }],
    [{ x: -rx, y: 0 }, { x: -rx, y: k * ry }, { x: -k * rx, y: ry }, { x: 0, y: ry }],
    [{ x: 0, y: ry }, { x: k * rx, y: ry }, { x: rx, y: k * ry }, { x: rx, y: 0 }],
  ];
  for (const [p, c1, c2, q] of quarters) out.push({ p: at(p.x, p.y), c1: at(c1.x, c1.y), c2: at(c2.x, c2.y), q: at(q.x, q.y) });
  return out;
}

/** Roots in [0,1] of cross(dir, B(t) − o) = 0, i.e. where the curve crosses a line. */
export function cubicLineRoots(b: Cubic, dir: Pt, o: Pt): { roots: number[]; tangent: boolean } {
  const { x, y } = cubicPower(b);
  const c = [
    dir.x * (y[0] - o.y) - dir.y * (x[0] - o.x),
    dir.x * y[1] - dir.y * x[1],
    dir.x * y[2] - dir.y * x[2],
    dir.x * y[3] - dir.y * x[3],
  ];
  return polyRoots(c, -1e-9, 1 + 1e-9);
}

/** Roots in [0,1] of |B(t) − centre|² = r². */
export function cubicCircleRoots(b: Cubic, c: Pt, r: number): { roots: number[]; tangent: boolean } {
  const { x, y } = cubicPower(b);
  const X = [x[0] - c.x, x[1], x[2], x[3]];
  const Y = [y[0] - c.y, y[1], y[2], y[3]];
  const XX = polyMul(X, X);
  const YY = polyMul(Y, Y);
  const g = XX.map((v, i) => v + (YY[i] ?? 0));
  g[0] -= r * r;
  return polyRoots(g, -1e-9, 1 + 1e-9);
}

/** Flattens the curve into n straight chords. */
export function cubicFlatten(b: Cubic, n: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) pts.push(cubicPoint(b, i / n));
  return pts;
}

export function cubicLen(b: Cubic): number {
  // Upper bound via the control polygon, averaged with the chord: fine for pruning.
  const d = (p: Pt, q: Pt) => Math.hypot(q.x - p.x, q.y - p.y);
  const poly = d(b.p, b.c1) + d(b.c1, b.c2) + d(b.c2, b.q);
  return (poly + d(b.p, b.q)) / 2;
}

export function cubicTransform(b: Cubic, fn: (p: Pt) => Pt): Cubic {
  return { p: fn(b.p), c1: fn(b.c1), c2: fn(b.c2), q: fn(b.q) };
}

export function cubicReversed(b: Cubic): Cubic {
  return { p: b.q, c1: b.c2, c2: b.c1, q: b.p };
}
