import { describe, expect, it } from 'vitest';
import { BOUNDS } from '../src/model/document';
import { type Cubic, cubicArea, cubicIntersect, cubicPoint, cubicSplit, ellipseToCubics } from '../src/engine/bezier';
import { polyRoots } from '../src/engine/poly';
import { buildArrangement } from '../src/engine/arrangement';
import { computeSplits } from '../src/engine/split';
import { type BezierStroke, type Stroke, lineXY } from '../src/engine/stroke';
import { pointInFace } from '../src/engine/region';
import { layerStrokes } from '../src/grids/grids';

const P = (x: number, y: number) => ({ x, y });

const frame = (): Stroke[] => [lineXY(0, 0, 1000, 0), lineXY(1000, 0, 1000, 1000), lineXY(1000, 1000, 0, 1000), lineXY(0, 1000, 0, 0)];

/** A closed, smooth four-anchor blob spanning 250..750 (the kind of path the pen tool draws). */
function blob(): Stroke[] {
  return [
    { kind: 'bezier', p: P(500, 250), c1: P(680, 250), c2: P(750, 320), q: P(750, 500) },
    { kind: 'bezier', p: P(750, 500), c1: P(750, 680), c2: P(680, 750), q: P(500, 750) },
    { kind: 'bezier', p: P(500, 750), c1: P(320, 750), c2: P(250, 680), q: P(250, 500) },
    { kind: 'bezier', p: P(250, 500), c1: P(250, 320), c2: P(320, 250), q: P(500, 250) },
  ];
}

describe('polynomial roots', () => {
  it('finds every real root of a cubic', () => {
    // (t − 0.2)(t − 0.5)(t − 0.9) = t³ − 1.6t² + 0.73t − 0.09
    const { roots } = polyRoots([-0.09, 0.73, -1.6, 1]);
    expect(roots).toHaveLength(3);
    expect(roots[0]).toBeCloseTo(0.2, 9);
    expect(roots[1]).toBeCloseTo(0.5, 9);
    expect(roots[2]).toBeCloseTo(0.9, 9);
  });

  it('reports a double root as a tangency exactly once', () => {
    // (t − 0.4)²(t + 3) = t³ + 2.2t² − 2.24t + 0.48
    const { roots, tangent } = polyRoots([0.48, -2.24, 2.2, 1]);
    expect(tangent).toBe(true);
    expect(roots).toHaveLength(1);
    expect(roots[0]).toBeCloseTo(0.4, 7);
  });

  it('finds the three roots of a degree-6 polynomial on [0, 1]', () => {
    // 2·T₆(t): roots at cos(π/12), cos(3π/12), cos(5π/12)
    const { roots } = polyRoots([-2, 0, 36, 0, -96, 0, 64]);
    expect(roots).toHaveLength(3);
    expect(roots[0]).toBeCloseTo(Math.cos((5 * Math.PI) / 12), 8);
    expect(roots[1]).toBeCloseTo(Math.cos((3 * Math.PI) / 12), 8);
    expect(roots[2]).toBeCloseTo(Math.cos(Math.PI / 12), 8);
  });
});

describe('cubic intersections', () => {
  it('finds the crossing of two curves with exact parameters', () => {
    const A = { p: P(100, 100), c1: P(300, 100), c2: P(300, 500), q: P(500, 500) };
    const B = { p: P(100, 500), c1: P(233.3333333, 366.6666667), c2: P(366.6666667, 233.3333333), q: P(500, 100) };
    const hits = cubicIntersect(A, B);
    expect(hits).toHaveLength(1);
    const [t, s] = hits[0];
    expect(t).toBeCloseTo(0.5, 6);
    expect(s).toBeCloseTo(0.5, 6);
    const a = cubicPoint(A, t);
    expect(a.x).toBeCloseTo(300, 6);
    expect(a.y).toBeCloseTo(300, 6);
  });

  it('converges on a tangency between curves', () => {
    // Both curves have a horizontal tangent at (500, 175).
    const A = { p: P(100, 400), c1: P(400, 100), c2: P(600, 100), q: P(900, 400) };
    const B = { p: P(300, 400), c1: P(400, 100), c2: P(600, 100), q: P(700, 400) };
    const hits = cubicIntersect(A, B);
    expect(hits).toHaveLength(1);
    for (const [t, s] of hits) {
      const a = cubicPoint(A, t);
      const b = cubicPoint(B, s);
      // Both curves are cut at a shared point; its position along the common tangent is
      // ill-conditioned by nature, but it stays on the true touch point to well under a pixel.
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-6);
      expect(Math.hypot(a.x - 500, a.y - 175)).toBeLessThan(0.01);
    }
  });

  it('splits a curve and keeps both halves on the original', () => {
    const A = { p: P(0, 0), c1: P(100, 0), c2: P(200, 400), q: P(400, 400) };
    const [l, r] = cubicSplit(A, 0.3);
    const mid = cubicPoint(A, 0.3);
    expect(Math.hypot(l.q.x - mid.x, l.q.y - mid.y)).toBeLessThan(1e-9);
    expect(Math.hypot(r.p.x - mid.x, r.p.y - mid.y)).toBeLessThan(1e-9);
    const onLeft = cubicPoint(l, 0.5);
    const onOrig = cubicPoint(A, 0.15);
    expect(Math.hypot(onLeft.x - onOrig.x, onLeft.y - onOrig.y)).toBeLessThan(1e-9);
  });

  it('cuts a curve and a tangent line in a single shared point', () => {
    const curve: BezierStroke = { kind: 'bezier', p: P(200, 500), c1: P(400, 300), c2: P(600, 300), q: P(800, 500) };
    const line = lineXY(0, 350, 1000, 350);
    const splits = computeSplits([curve, line]);
    expect(splits[0]).toHaveLength(1);
    expect(splits[1]).toHaveLength(1);
    expect(splits[0][0]).toBeCloseTo(0.5, 5);
  });

  it('cuts a curve against a circle: crossings and a tangency', () => {
    const circ: Stroke[] = [
      { kind: 'arc', p: P(200, 500), q: P(800, 500), sweep: Math.PI },
      { kind: 'arc', p: P(800, 500), q: P(200, 500), sweep: Math.PI },
    ];
    // Touches the top of the circle exactly once (the two semicircles also split each other at their ends).
    const touch: BezierStroke = { kind: 'bezier', p: P(100, 500), c1: P(300, 100), c2: P(700, 100), q: P(900, 500) };
    const t = computeSplits([touch, ...circ]);
    expect(t[0]).toEqual([0.5]);
    expect(t[1]).toHaveLength(3);
    expect(t[1].filter((v) => v !== 0 && v !== 1)).toEqual([0.5]);
    expect(t[2]).toEqual([1, 0]);
    // Passes over the circle: two crossings with the upper semicircle, none with the lower one.
    const cross: BezierStroke = { kind: 'bezier', p: P(100, 500), c1: P(300, 250), c2: P(700, 250), q: P(900, 500) };
    const c = computeSplits([cross, ...circ]);
    const interior = (v: number[]): number[] => v.filter((x) => x !== 0 && x !== 1);
    expect(interior(c[0])).toHaveLength(2);
    expect(interior(c[1])).toHaveLength(2);
    expect(interior(c[2])).toHaveLength(0);
    for (const t of interior(c[0])) {
      // Both curves are cut at the same point.
      const pt = cubicPoint(cross, t);
      expect(Math.hypot(pt.x - 500, pt.y - 500)).toBeCloseTo(300, 6);
    }
    // An arrangement built from it stays exact.
    const arr = buildArrangement([...frame(), ...circ, cross], BOUNDS);
    expect(arr.faces.reduce((s, f) => s + f.area, 0)).toBeCloseTo(1_000_000, 4);
  });
});

describe('arrangement with Béziers', () => {
  const grid = layerStrokes({ type: 'square', density: 5, rotation: 0, x: 0, y: 0 });

  it('keeps cells tiling the artboard exactly when curves cut through a grid', () => {
    const arr = buildArrangement([...grid, ...blob()], BOUNDS);
    const total = arr.faces.reduce((s, f) => s + f.area, 0);
    expect(total).toBeCloseTo(1_000_000, 4);
    // 25 grid cells; the blob crosses grid lines at exactly 8 points, each arc splitting a cell.
    expect(arr.faces.length).toBe(33);
    expect(arr.faces.some((f) => f.loop.some((h) => arr.heKind[h] === 2))).toBe(true);
    expect(arr.gridPath).toContain('C');
  });

  it('measures the area enclosed by a closed curve exactly', () => {
    const arr = buildArrangement([...frame(), ...blob()], BOUNDS);
    const inner = arr.faces.find((f) => f.area < 500_000)!;
    const expected = Math.abs(blob().reduce((s, c) => s + cubicArea(c as Cubic), 0));
    expect(inner.area).toBeCloseTo(expected, 5);
    // A circle approximated by four cubics is within 0.03% of πr².
    const circ = Math.abs(ellipseToCubics(500, 500, 300, 300, 0).reduce((s, c) => s + cubicArea(c), 0));
    expect(Math.abs(circ - Math.PI * 300 * 300)).toBeLessThan(0.0003 * Math.PI * 300 * 300);
  });

  it('handles a lone closed curve as a nested region', () => {
    const arr = buildArrangement([...frame(), ...blob()], BOUNDS);
    expect(arr.faces).toHaveLength(2);
    const outer = arr.faces.find((f) => f.holes.length === 1);
    const inner = arr.faces.find((f) => f.holes.length === 0 && f.area < 500_000);
    expect(outer).toBeDefined();
    expect(inner).toBeDefined();
    expect(inner!.area).toBeGreaterThan(200_000);
    expect(inner!.area).toBeLessThan(250_000);
    expect(outer!.area + inner!.area).toBeCloseTo(1_000_000, 3);
    expect(inner!.path).toContain('C');
    expect(pointInFace(arr, inner!, P(500, 500))).toBe(true);
    expect(pointInFace(arr, inner!, P(100, 100))).toBe(false);
  });

  it('builds an ellipse from cubics and intersects it with the grid', () => {
    const ell = ellipseToCubics(500, 500, 300, 200, 0.4).map((c) => ({ kind: 'bezier' as const, ...c }));
    const arr = buildArrangement([...grid, ...ell], BOUNDS);
    expect(arr.faces.reduce((s, f) => s + f.area, 0)).toBeCloseTo(1_000_000, 3);
    const lone = buildArrangement([...frame(), ...ell], BOUNDS);
    const inner = lone.faces.find((f) => f.area < 500_000)!;
    expect(inner.area / (Math.PI * 300 * 200)).toBeCloseTo(1, 3);
  });

  it('does not create slivers where a curve merely touches grid lines', () => {
    // The curve dips to y = 350 exactly: tangent to nothing in a 5x5 grid, but
    // here it is tangent to the added horizontal line, which is also crossed by the grid.
    const curve: BezierStroke = { kind: 'bezier', p: P(200, 500), c1: P(400, 300), c2: P(600, 300), q: P(800, 500) };
    const arr = buildArrangement([...grid, lineXY(0, 350, 1000, 350), curve], BOUNDS);
    expect(arr.faces.reduce((s, f) => s + f.area, 0)).toBeCloseTo(1_000_000, 4);
    const smallest = Math.min(...arr.faces.map((f) => f.area));
    expect(smallest).toBeGreaterThan(1);
  });
});
