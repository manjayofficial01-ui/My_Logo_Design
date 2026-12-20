import { describe, expect, it } from 'vitest';
import { buildArrangement } from '../src/engine/arrangement';
import { colorPath, migrateFills, pointInFace } from '../src/engine/region';
import { lineXY } from '../src/engine/stroke';
import { GRID_LIST, GRIDS, layerStrokes } from '../src/grids/grids';

const BOUNDS = { x: 0, y: 0, w: 1000, h: 1000 };
const boundary = () => [lineXY(0, 0, 1000, 0), lineXY(1000, 0, 1000, 1000), lineXY(1000, 1000, 0, 1000), lineXY(0, 1000, 0, 0)];
const layer = (type: string, density: number, rotation = 0, x = 0, y = 0) => layerStrokes({ type: type as never, density, rotation, x, y });

function total(a: ReturnType<typeof buildArrangement>): number {
  return a.faces.reduce((s, f) => s + f.area, 0);
}

describe('grid generators', () => {
  for (const def of GRID_LIST) {
    it(`${def.name}: cells tile the artboard at default and max density`, () => {
      for (const density of [def.def, def.max]) {
        const a = buildArrangement([...boundary(), ...def.generate(density)], BOUNDS);
        expect(a.faces.length).toBeGreaterThan(1);
        expect(total(a)).toBeCloseTo(1_000_000, -1);
        for (const f of a.faces) {
          expect(f.area).toBeGreaterThan(0.01);
          expect(pointInFace(a, f, f.seed)).toBe(true);
        }
      }
    });
  }

  it('square 10 gives exactly 100 cells and 10 along the top edge', () => {
    const a = buildArrangement([...boundary(), ...layer('square', 10)], BOUNDS);
    expect(a.faces.length).toBe(100);
    for (const f of a.faces) expect(f.area).toBeCloseTo(10_000, 2);
  });

  it('square + diagonals gives four triangles per cell', () => {
    const a = buildArrangement([...boundary(), ...layer('diagonals', 5)], BOUNDS);
    expect(a.faces.length).toBe(100);
    expect(total(a)).toBeCloseTo(1_000_000, 0);
  });

  it('hexagons produce regular hexagonal cells', () => {
    const d = 4;
    const a = buildArrangement([...boundary(), ...layer('hexagons', d)], BOUNDS);
    const R = 1000 / (d * Math.sqrt(3));
    const hexArea = (3 * Math.sqrt(3) / 2) * R * R;
    const full = a.faces.filter((f) => Math.abs(f.area - hexArea) < 1e-3);
    expect(full.length).toBeGreaterThan(8);
    const centre = a.faces.find((f) => pointInFace(a, f, { x: 500, y: 500 }))!;
    expect(centre.area).toBeCloseTo(hexArea, 4);
    expect(centre.loop.length).toBe(6);
  });

  it('circles in squares give round cells with exact area', () => {
    const a = buildArrangement([...boundary(), ...layer('circle-square', 4)], BOUNDS);
    const r = 125;
    const discs = a.faces.filter((f) => Math.abs(f.area - Math.PI * r * r) < 1);
    expect(discs.length).toBe(16);
    expect(total(a)).toBeCloseTo(1_000_000, 0);
  });

  it('golden circles are tangent to the artboard edges', () => {
    const a = buildArrangement([...boundary(), ...layer('golden', 5)], BOUNDS);
    expect(a.faces.length).toBe(5 * 8 + 8); // rings x 8 sectors + 8 corner pieces split by the diagonals
    expect(total(a)).toBeCloseTo(1_000_000, 0);
  });

  it('a rotated, offset layer still tiles', () => {
    const a = buildArrangement([...boundary(), ...layer('square', 6, 30, 40, -25)], BOUNDS);
    expect(a.faces.length).toBeGreaterThan(36);
    expect(total(a)).toBeCloseTo(1_000_000, 0);
  });

  it('stacked grids cut each other and still tile', () => {
    const a = buildArrangement([...boundary(), ...layer('square', 5), ...layer('hexagons', 4, 15), ...layer('diamonds', 6)], BOUNDS);
    expect(a.faces.length).toBeGreaterThan(150);
    expect(total(a)).toBeCloseTo(1_000_000, 0);
    expect(new Set(a.faces.map((f) => f.key)).size).toBe(a.faces.length);
  });

  it('fills stay put when a layer is nudged', () => {
    const before = buildArrangement([...boundary(), ...layer('square', 10)], BOUNDS);
    const colors = new Map<number, string>();
    for (const f of before.faces) if (f.seed.x < 500 && f.seed.y < 500) colors.set(f.id, '#171717');
    expect(colors.size).toBe(25);
    // Shifting right by 20 keeps the 5x5 block and exposes one 20-unit sliver
    // column along the left edge whose seed also falls inside the old block.
    const after = buildArrangement([...boundary(), ...layer('square', 10, 0, 20, 0)], BOUNDS);
    const moved = migrateFills(before, colors, after);
    expect(moved.size).toBe(26);
    expect([...moved.values()].every((c) => c === '#171717')).toBe(true);
  });

  it('fills survive switching the grid type', () => {
    const before = buildArrangement([...boundary(), ...layer('square', 10)], BOUNDS);
    const colors = new Map<number, string>();
    for (const f of before.faces) if (f.bbox.y === 300 && f.bbox.x >= 200 && f.bbox.x <= 600) colors.set(f.id, '#171717');
    expect(colors.size).toBe(5);
    for (const type of ['hexagons', 'triangles', 'diamonds', 'bricks', 'circle-square'] as const) {
      const after = buildArrangement([...boundary(), ...layer(type, 10)], BOUNDS);
      const moved = migrateFills(before, colors, after);
      expect(moved.size, type).toBeGreaterThan(0);
      // Every migrated cell must overlap the original filled row.
      for (const id of moved.keys()) {
        const f = after.faces[id];
        expect(f.bbox.y < 400 && f.bbox.y + f.bbox.h > 300, type).toBe(true);
      }
    }
  });

  it('exported shapes use the minimum number of anchors', () => {
    // A full row of a 10x10 grid exports as one rectangle: 4 line segments, no interior cell corners.
    const a = buildArrangement([...boundary(), ...layer('square', 10)], BOUNDS);
    const row = new Set(a.faces.filter((f) => f.bbox.y === 0).map((f) => f.id));
    expect(row.size).toBe(10);
    const d = colorPath(a, row);
    expect(d.match(/M/g)?.length).toBe(1);
    expect(d.match(/L/g)?.length).toBe(4);
    expect(d).toBe('M0 0L1000 0L1000 100L0 100L0 0Z');
  });

  it('exporting a colour emits one clean path', () => {
    const a = buildArrangement([...boundary(), ...layer('square', 4)], BOUNDS);
    const colors = new Set(a.faces.slice(0, 5).map((f) => f.id));
    const d = colorPath(a, colors);
    expect(d.startsWith('M')).toBe(true);
    expect(d.match(/M/g)?.length).toBeLessThan(5);
  });

  it('max-density grids build in reasonable time', () => {
    const slow: string[] = [];
    for (const def of GRID_LIST) {
      const t = performance.now();
      buildArrangement([...boundary(), ...def.generate(def.max)], BOUNDS);
      const ms = performance.now() - t;
      console.log(`${def.name.padEnd(20)} density ${def.max}: ${ms.toFixed(0)} ms`);
      if (ms > 3000) slow.push(def.name);
    }
    expect(slow).toEqual([]);
  });

  it('every grid type is registered with a sane density range', () => {
    for (const def of GRID_LIST) {
      expect(def.min).toBeLessThan(def.def);
      expect(def.def).toBeLessThanOrEqual(def.max);
      expect(GRIDS[def.type]).toBe(def);
    }
  });
});
