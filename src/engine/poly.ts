/**
 * Small dense polynomial toolkit (coefficients ordered low → high degree).
 * Used to find exact intersections between cubic Béziers and lines / circles.
 */

export type Poly = number[];

export function polyEval(c: Poly, x: number): number {
  let v = 0;
  for (let i = c.length - 1; i >= 0; i--) v = v * x + c[i];
  return v;
}

export function polyDerivative(c: Poly): Poly {
  return c.slice(1).map((v, i) => v * (i + 1));
}

export function polyMul(a: Poly, b: Poly): Poly {
  const out = new Array<number>(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) out[i + j] += a[i] * b[j];
  }
  return out;
}

function trim(c: Poly): Poly {
  let n = c.length;
  let scale = 0;
  for (const v of c) scale = Math.max(scale, Math.abs(v));
  const min = 1e-14 * (scale || 1);
  while (n > 1 && Math.abs(c[n - 1]) <= min) n--;
  return c.slice(0, n);
}

export interface RootResult {
  /** Real roots inside [lo, hi], sorted ascending. */
  roots: number[];
  /** True when at least one root is a tangency (a double root) rather than a clean crossing. */
  tangent: boolean;
}

/**
 * All real roots of a polynomial inside [lo, hi].
 *
 * Roots of the derivative split the interval into monotonic pieces; on each
 * piece a root is either a sign change (found by bisection) or sits exactly at
 * a critical point (a tangency). This is numerically stable where closed-form
 * cubic formulas lose half their digits near a double root.
 */
export function polyRoots(c: Poly, lo = 0, hi = 1): RootResult {
  c = trim(c);
  const deg = c.length - 1;
  let scale = 0;
  for (const v of c) scale += Math.abs(v);
  if (deg < 1) return { roots: [], tangent: scale > 0 ? false : true };
  const tol = 1e-10 * scale;
  if (deg === 1) {
    const r = -c[0] / c[1];
    return { roots: r >= lo && r <= hi ? [r] : [], tangent: false };
  }
  const crit = polyRoots(polyDerivative(c), lo, hi).roots;
  const pts: number[] = [];
  const push = (x: number) => {
    if (x < lo || x > hi) return;
    if (pts.length && x - pts[pts.length - 1] < 1e-12) return;
    pts.push(x);
  };
  push(lo);
  for (const x of crit) push(x);
  push(hi);
  const roots: number[] = [];
  let tangent = false;
  const values = pts.map((x) => polyEval(c, x));
  const bisect = (a: number, fa: number, b: number): number => {
    for (let i = 0; i < 200; i++) {
      const m = (a + b) / 2;
      if (m <= a || m >= b) break;
      const fm = polyEval(c, m);
      if (fm === 0) return m;
      if ((fa < 0) === (fm < 0)) {
        a = m;
        fa = fm;
      } else {
        b = m;
      }
    }
    return (a + b) / 2;
  };
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const fa = values[i];
    const fb = values[i + 1];
    const nearA = Math.abs(fa) <= tol;
    const nearB = Math.abs(fb) <= tol;
    if (i === 0 && nearA) roots.push(a);
    if (nearB) {
      // A zero at an interior critical point is a tangency; at `hi` it is just the endpoint.
      if (i + 1 < pts.length - 1) tangent = true;
      roots.push(b);
      continue;
    }
    // `a` itself already accounts for the root; do not count it again from the sign change.
    if (nearA) continue;
    if ((fa < 0) !== (fb < 0)) roots.push(bisect(a, fa, b));
  }
  const out: number[] = [];
  for (const r of roots) {
    if (out.length && r - out[out.length - 1] < 1e-12) continue;
    out.push(r);
  }
  return { roots: out, tangent };
}
