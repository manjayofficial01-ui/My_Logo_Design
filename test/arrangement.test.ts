import { describe, expect, it } from 'vitest';
import { buildArrangement } from '../src/engine/arrangement';
import { colorPath, faceArea, mergeFaces, pointInFace } from '../src/engine/region';
import { circleStrokes, lineXY } from '../src/engine/stroke';

const BOUNDS = { x: 0, y: 0, w: 1000, h: 1000 };
const boundary = () => [lineXY(0, 0, 1000, 0), lineXY(1000, 0, 1000, 1000), lineXY(1000, 1000, 0, 1000), lineXY(0, 1000, 0, 0)];

/** Faces of a proper planar subdivision must tile the artboard exactly. */
function expectTiling(strokes: ReturnType<typeof boundary>, count: number): void {
  const a = buildArrangement(strokes, BOUNDS);
  expect(a.faces.length).toBe(count);
  const total = a.faces.reduce((s, f) => s + f.area, 0);
  expect(total).toBeCloseTo(1_000_000, 2);
  for (const f of a.faces) {
    expect(f.area).toBeGreaterThan(0);
    expect(pointInFace(a, f, f.seed)).toBe(true);
  }
  expect(new Set(a.faces.map((f) => f.key)).size).toBe(count);
}

describe('arrangement', () => {
  it('an empty artboard is a single cell', () => {
    expectTiling(boundary(), 1);
  });

  it('a 4x4 square grid yields 16 equal cells', () => {
    const strokes = [...boundary()];
    for (let i = 1; i < 4; i++) {
      strokes.push(lineXY(i * 250, 0, i * 250, 1000), lineXY(0, i * 250, 1000, i * 250));
    }
    const a = buildArrangement(strokes, BOUNDS);
    expectTiling(strokes, 16);
    for (const f of a.faces) expect(f.area).toBeCloseTo(62_500, 4);
  });

  it('two overlapping circles yield two crescents and a lens', () => {
    const strokes = [...boundary(), ...circleStrokes({ x: 400, y: 500 }, 300), ...circleStrokes({ x: 600, y: 500 }, 300)];
    const a = buildArrangement(strokes, BOUNDS);
    expectTiling(strokes, 4);
    const lens = a.faces.find((f) => pointInFace(a, f, { x: 500, y: 500 }));
    expect(lens).toBeDefined();
    // Lens area of two r=300 circles with centres 200 apart.
    const expected = 2 * 300 * 300 * Math.acos(100 / 300) - 100 * Math.sqrt(4 * 300 * 300 - 200 * 200);
    expect(lens!.area).toBeCloseTo(expected, 0);
  });

  it('merging a crescent with the lens produces a seamless full circle', () => {
    const strokes = [...boundary(), ...circleStrokes({ x: 400, y: 500 }, 300), ...circleStrokes({ x: 600, y: 500 }, 300)];
    const a = buildArrangement(strokes, BOUNDS);
    const left = a.faces.find((f) => pointInFace(a, f, { x: 200, y: 500 }))!;
    const lens = a.faces.find((f) => pointInFace(a, f, { x: 500, y: 500 }))!;
    const loops = mergeFaces(a, new Set([left.id, lens.id]));
    expect(loops.length).toBe(1);
    expect(faceArea(a, loops[0])).toBeCloseTo(Math.PI * 300 * 300, 0);
    const d = colorPath(a, new Set([left.id, lens.id]));
    expect(d.match(/M/g)?.length).toBe(1);
  });

  it('nested disconnected circles become holes of their container', () => {
    const strokes = [...boundary(), ...circleStrokes({ x: 500, y: 500 }, 300), ...circleStrokes({ x: 500, y: 500 }, 150)];
    const a = buildArrangement(strokes, BOUNDS);
    expectTiling(strokes, 3);
    const outer = a.faces.find((f) => pointInFace(a, f, { x: 50, y: 50 }))!;
    const ring = a.faces.find((f) => pointInFace(a, f, { x: 500, y: 250 }))!;
    const disk = a.faces.find((f) => pointInFace(a, f, { x: 500, y: 500 }))!;
    expect(outer.holes).toEqual([ring.id]);
    expect(ring.holes).toEqual([disk.id]);
    expect(disk.holes).toEqual([]);
    expect(pointInFace(a, outer, { x: 500, y: 500 })).toBe(false);
    expect(pointInFace(a, ring, { x: 500, y: 500 })).toBe(false);
    // Areas are effective region areas: the container loses its hole's whole loop.
    expect(outer.area).toBeCloseTo(1_000_000 - Math.PI * 300 * 300, 0);
    expect(ring.area).toBeCloseTo(Math.PI * (300 * 300 - 150 * 150), 0);
    expect(disk.area).toBeCloseTo(Math.PI * 150 * 150, 0);
    // Filling the ring only: the outer face and the disk must appear as holes.
    const d = colorPath(a, new Set([ring.id]));
    expect(d.match(/M/g)?.length).toBe(2);
  });

  it('a tangent line touches a circle without cutting it', () => {
    const strokes = [...boundary(), lineXY(0, 200, 1000, 200), ...circleStrokes({ x: 500, y: 500 }, 300)];
    // The line splits the top strip at the tangent point; the circle interior stays whole.
    expectTiling(strokes, 3);
    const a = buildArrangement(strokes, BOUNDS);
    expect(a.verts.filter((v) => Math.abs(v.x - 500) < 1e-6 && Math.abs(v.y - 200) < 1e-6).length).toBe(1);
  });

  it('coincident edges from stacked identical grids are deduplicated', () => {
    const grid = () => {
      const s: ReturnType<typeof boundary> = [...boundary()];
      for (let i = 0; i <= 4; i++) s.push(lineXY(i * 250, 0, i * 250, 1000), lineXY(0, i * 250, 1000, i * 250));
      return s;
    };
    const a = buildArrangement([...grid(), ...grid()], BOUNDS);
    expectTiling([...grid(), ...grid()], 16);
    const single = buildArrangement(grid(), BOUNDS);
    expect(a.edges.length).toBe(single.edges.length);
  });

  it('a line cutting a circle is split at both crossings', () => {
    const strokes = [...boundary(), lineXY(0, 500, 1000, 500), ...circleStrokes({ x: 500, y: 500 }, 300)];
    expectTiling(strokes, 4);
    const a = buildArrangement(strokes, BOUNDS);
    const half = a.faces.filter((f) => Math.abs(f.area - (Math.PI * 300 * 300) / 2) < 1);
    expect(half.length).toBe(2);
  });
});
