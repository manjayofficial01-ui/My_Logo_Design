import { describe, expect, it } from 'vitest';
import { cubicPoint } from '../src/engine/bezier';
import { BOUNDS, buildDocArrangement, defaultDocument, internStyle, parseStyle, sanitizeDocument } from '../src/model/document';
import { insertAnchor, isSmooth, nearestOnPath, pullHandles, removeAnchor } from '../src/model/pen';
import {
  type Anchor,
  type PathShape,
  cloneShape,
  createEllipse,
  createPath,
  createPolygon,
  createRect,
  pathSegments,
  pointInShape,
  roundPathCorner,
  shapeCorners,
  scaleShape,
  shapeBBox,
  shapeDistance,
  shapeStrokes,
  translateShape,
} from '../src/model/shapes';
import { EditorStore } from '../src/app/store';
import { GRIDS, layerStrokes } from '../src/grids/grids';

const P = (x: number, y: number) => ({ x, y });

describe('shape strokes', () => {
  it('rect: four lines, rotated about its centre', () => {
    const r = createRect(400, 400, 200, 200);
    expect(shapeStrokes(r)).toHaveLength(4);
    const rotated = createRect(400, 400, 200, 200);
    rotated.rotation = 45;
    const xs = shapeStrokes(rotated).flatMap((s) => [s.p.x, s.q.x]);
    expect(Math.min(...xs)).toBeCloseTo(500 - Math.SQRT2 * 100, 6);
    expect(Math.max(...xs)).toBeCloseTo(500 + Math.SQRT2 * 100, 6);
  });

  it('circle: exact arcs; ellipse: four cubics', () => {
    expect(shapeStrokes(createEllipse(500, 500, 200, 200)).every((s) => s.kind === 'arc')).toBe(true);
    const ell = shapeStrokes(createEllipse(500, 500, 300, 150));
    expect(ell).toHaveLength(4);
    expect(ell.every((s) => s.kind === 'bezier')).toBe(true);
    expect(shapeBBox(createEllipse(500, 500, 300, 150)).w).toBeCloseTo(600, 6);
  });

  it('polygon: one line per side', () => {
    const p = createPolygon(500, 500, 200, 6);
    const st = shapeStrokes(p);
    expect(st).toHaveLength(6);
    const lengths = st.map((s) => Math.hypot(s.q.x - s.p.x, s.q.y - s.p.y));
    for (const l of lengths) expect(l).toBeCloseTo(200, 6);
  });

  it('pen path: straight segments stay lines, handled segments become cubics', () => {
    const open = createPath([
      { p: P(100, 100), hIn: null, hOut: null },
      { p: P(300, 100), hIn: null, hOut: P(400, 100) },
      { p: P(500, 300), hIn: P(400, 300), hOut: null },
    ]);
    const st = shapeStrokes(open);
    expect(st.map((s) => s.kind)).toEqual(['line', 'bezier']);
    const closed = createPath(open.anchors, true);
    expect(shapeStrokes(closed)).toHaveLength(3);
    // A segment whose handles sit on its anchors is emitted as an exact line.
    const degenerate = createPath([
      { p: P(0, 0), hIn: null, hOut: P(0, 0) },
      { p: P(100, 0), hIn: P(100, 0), hOut: null },
    ]);
    expect(shapeStrokes(degenerate)[0].kind).toBe('line');
  });

  it('shapes cut cells and the cells still tile the artboard exactly', () => {
    const doc = defaultDocument();
    doc.layers[0].density = 10;
    doc.shapes = [createRect(250, 250, 500, 500), createEllipse(500, 500, 150, 150), createPolygon(500, 500, 400, 6)];
    const arr = buildDocArrangement(doc);
    expect(arr.faces.reduce((s, f) => s + f.area, 0)).toBeCloseTo(1_000_000, 4);
    expect(arr.faces.length).toBeGreaterThan(100);
    const plain = buildArrangementPlain();
    expect(arr.faces.length).toBeGreaterThan(plain.faces.length);
  });
});

function buildArrangementPlain() {
  const doc = defaultDocument();
  doc.layers[0].density = 10;
  return buildDocArrangement(doc);
}

describe('shape transforms and hit-testing', () => {
  it('translates and scales every kind, and measures distance and containment', () => {
    const rect = createRect(400, 400, 200, 200);
    translateShape(rect, 10, 20);
    expect(rect.x).toBe(410);
    expect(rect.y).toBe(420);
    scaleShape(rect, 2, P(400, 400));
    expect(shapeBBox(rect).w).toBeCloseTo(400, 9);
    const path = createPath([
      { p: P(100, 100), hIn: null, hOut: P(200, 100) },
      { p: P(300, 300), hIn: P(250, 250), hOut: null },
    ]);
    const before = shapeBBox(path);
    translateShape(path, 5, 5);
    const after = shapeBBox(path);
    expect(after.x - before.x).toBeCloseTo(5, 9);
    const scaled = cloneShape(path);
    scaleShape(scaled, 2, P(0, 0));
    expect(shapeBBox(scaled).w).toBeCloseTo(before.w * 2, 6);

    const circle = createEllipse(500, 500, 200, 200);
    expect(shapeDistance(circle, P(500, 600))).toBe(0);
    expect(shapeDistance(circle, P(500, 800))).toBeCloseTo(100, 9);
    expect(pointInShape(circle, P(500, 500))).toBe(true);
    expect(pointInShape(circle, P(100, 100))).toBe(false);
    expect(pointInShape(createPolygon(500, 500, 100, 3, -90), P(500, 500))).toBe(true);
  });
});

describe('pen path editing', () => {
  const curve = (): PathShape =>
    createPath([
      { p: P(100, 500), hIn: null, hOut: P(300, 100) },
      { p: P(900, 500), hIn: P(700, 100), hOut: null },
    ]);

  it('inserts an anchor on a segment without changing the curve', () => {
    const path = curve();
    const hit = nearestOnPath(path, P(500, 250))!;
    expect(hit.seg).toBe(0);
    expect(hit.t).toBeCloseTo(0.5, 2);
    const before = pathSegments(path)[0];
    const midBefore = cubicPoint(before, 0.5);
    insertAnchor(path, hit.seg, 0.5);
    expect(path.anchors).toHaveLength(3);
    const segs = pathSegments(path);
    const midAfter = cubicPoint(segs[0], 1);
    expect(Math.hypot(midAfter.x - midBefore.x, midAfter.y - midBefore.y)).toBeLessThan(1e-9);
    // The second half still ends where the original ended, with the original handle.
    expect(segs[1].c2).toEqual(before.c2);
  });

  it('inserts a corner on a straight segment', () => {
    const path = createPath([
      { p: P(0, 0), hIn: null, hOut: null },
      { p: P(100, 0), hIn: null, hOut: null },
    ]);
    const i = insertAnchor(path, 0, 0.25);
    expect(i).toBe(1);
    expect(path.anchors[1].p).toEqual(P(25, 0));
    expect(path.anchors[1].hIn).toBeNull();
    expect(path.anchors[1].hOut).toBeNull();
  });

  it('removes anchors and joins the neighbours with their existing handles', () => {
    const path = createPath([
      { p: P(0, 0), hIn: null, hOut: P(50, 0) },
      { p: P(100, 0), hIn: P(75, 0), hOut: P(125, 0) },
      { p: P(200, 0), hIn: P(150, 0), hOut: null },
    ]);
    removeAnchor(path, 1);
    expect(path.anchors).toHaveLength(2);
    const seg = pathSegments(path)[0];
    expect(seg.c1).toEqual(P(50, 0));
    expect(seg.c2).toEqual(P(150, 0));
  });

  it('pulls out symmetric handles (smooth point) and reports smoothness', () => {
    const a: Anchor = { p: P(100, 100), hIn: null, hOut: null };
    expect(isSmooth(a)).toBe(false);
    pullHandles(a, 50, 0);
    expect(a.hOut).toEqual(P(150, 100));
    expect(a.hIn).toEqual(P(50, 100));
    expect(isSmooth(a)).toBe(true);
  });
});

describe('cell styles', () => {
  it('interns equal styles into one object', () => {
    const a = internStyle('#FF0000', null);
    const b = internStyle('#ff0000', null);
    expect(a).toBe(b);
    expect(a.fill).toBe('#ff0000');
    const s = internStyle(null, '#EF4444', 3.45);
    expect(s.width).toBe(3.5);
    expect(internStyle('#111111', null, 9).width).toBe(0);
  });

  it('parses v1 colour strings and v2 style objects', () => {
    expect(parseStyle('#ABCDEF')).toEqual(internStyle('#abcdef', null));
    expect(parseStyle({ fill: '#171717', stroke: '#EF4444', width: 2 })).toEqual(internStyle('#171717', '#ef4444', 2));
    expect(parseStyle('red')).toBeNull();
    expect(parseStyle({ fill: null, stroke: null })).toBeNull();
  });

  it('migrates a version 1 project (cut lines + plain colour fills)', () => {
    const v1 = {
      version: 1,
      name: 'Old logo',
      background: '#FFFFFF',
      layers: [{ type: 'square', density: 10, rotation: 0, x: 0, y: 0, visible: true }],
      lines: [{ id: 'l1', p: { x: 0, y: 500 }, q: { x: 1000, y: 500 } }],
      fills: { 'a,b': '#171717' },
      seeds: { 'a,b': { x: 1, y: 1 } },
    };
    const doc = sanitizeDocument(v1)!;
    expect(doc.version).toBe(2);
    expect(doc.shapes).toHaveLength(1);
    expect(doc.shapes[0].kind).toBe('line');
    expect(doc.fills['a,b']).toEqual(internStyle('#171717', null));
  });

  it('round-trips a version 2 project through JSON', () => {
    const doc = defaultDocument();
    doc.shapes = [createRect(100, 100, 300, 200), createPath([{ p: P(10, 10), hIn: null, hOut: P(20, 5) }, { p: P(30, 30), hIn: null, hOut: null }], true)];
    doc.fills.k = internStyle('#171717', '#EF4444', 2);
    doc.seeds.k = P(5, 5);
    const back = sanitizeDocument(JSON.parse(JSON.stringify(doc)))!;
    expect(back.shapes.map((s) => s.kind)).toEqual(['rect', 'path']);
    expect(back.shapes[1]).toMatchObject({ kind: 'path', closed: true });
    expect((back.shapes[1] as PathShape).anchors[0].hOut).toEqual(P(20, 5));
    expect(back.fills.k).toEqual(internStyle('#171717', '#ef4444', 2));
    expect(sanitizeDocument({ version: 7 })).toBeNull();
    expect(sanitizeDocument('nope')).toBeNull();
  });

  it('clamps untrusted shape data', () => {
    const doc = sanitizeDocument({
      version: 2,
      layers: [],
      shapes: [
        { kind: 'polygon', sides: 99, r: -5 },
        { kind: 'rect', w: 'big' },
        { kind: 'path', anchors: 'nope' },
        { kind: 'unknown' },
      ],
    })!;
    expect(doc.layers).toHaveLength(1);
    expect(doc.shapes).toHaveLength(2);
    expect(doc.shapes[0]).toMatchObject({ kind: 'polygon', sides: 12, r: 0 });
    expect(doc.shapes[1]).toMatchObject({ kind: 'rect', w: 0 });
  });
});

describe('store with shapes and styles', () => {
  it('moves a shape inside a transaction and keeps fills', () => {
    const store = new EditorStore(defaultDocument());
    const rect = store.addShape(createRect(250, 250, 500, 500));
    // The grid cell [300,400]x[300,400] lies wholly inside the rectangle.
    const cell = store.arr.faces.find((f) => f.seed.x > 320 && f.seed.y > 320 && f.seed.x < 380 && f.seed.y < 380 && f.area > 9000)!;
    const style = internStyle('#171717', '#EF4444', 2);
    store.paint(cell.id, style);
    store.endTransaction();
    const before = store.arr.faces.length;
    store.begin();
    // Far enough that the painted grid cell is left whole.
    store.updateShape(rect.id, (s) => translateShape(s, 200, 0), true);
    store.endTransaction();
    expect(store.doc.shapes[0]).toMatchObject({ x: 450 });
    expect(store.arr.faces.length).toBe(before);
    // Paint belongs to the canvas, not the shape: the cell keeps its style where it was painted.
    const same = store.arr.faces.find((f) => f.seed.x > 320 && f.seed.y > 320 && f.seed.x < 380 && f.seed.y < 380 && f.area > 9000)!;
    expect(store.styles.get(same.id)).toBe(style);
    expect(store.canUndo).toBe(true);
    store.undo();
    expect(store.doc.shapes[0]).toMatchObject({ x: 250 });
    store.removeShape(rect.id);
    expect(store.doc.shapes).toHaveLength(0);
  });

  it('paints strokes and serialises them into the document', () => {
    const store = new EditorStore(defaultDocument());
    const f = store.arr.faces[0];
    const outlined = internStyle(null, '#0EA5E9', 4);
    store.paint(f.id, outlined);
    store.endTransaction();
    expect(store.doc.fills[f.key]).toBe(outlined);
    const reloaded = new EditorStore(JSON.parse(JSON.stringify(store.doc)));
    expect(reloaded.styles.get(reloaded.arr.faces[0].id)).toBe(outlined);
  });

  it('exposes grid density ranges for every type', () => {
    for (const g of Object.values(GRIDS)) {
      const doc = defaultDocument();
      doc.layers[0] = { id: 'x', type: g.type, density: g.min, rotation: 0, x: 0, y: 0, visible: true };
      const strokes = layerStrokes(doc.layers[0]);
      expect(strokes.length).toBeGreaterThan(0);
      const arr = buildDocArrangement(doc);
      expect(arr.faces.reduce((s, x) => s + x.area, 0)).toBeCloseTo(1_000_000, 2);
      void BOUNDS;
    }
  });
});

describe('corner rounding (Direct select)', () => {
  it('is sharp by default: four lines', () => {
    const s = createRect(0, 0, 100, 100);
    expect(shapeStrokes(s).map((k) => k.kind)).toEqual(['line', 'line', 'line', 'line']);
  });

  it('turns one corner into a curve that stays inside the corner', () => {
    const s = createRect(0, 0, 100, 100);
    s.corners[0] = 20;
    const strokes = shapeStrokes(s);
    expect(strokes.map((k) => k.kind)).toEqual(['line', 'line', 'line', 'line', 'bezier']);
    const c = strokes[4];
    expect(c.kind === 'bezier' && [c.p, c.q]).toEqual([{ x: 0, y: 20 }, { x: 20, y: 0 }]);
    // The cubic never leaves the 20x20 corner box and touches the diagonal at its midpoint.
    for (let t = 0; t <= 1; t += 0.05) {
      const p = c.kind === 'bezier' ? cubicPoint(c, t) : { x: 99, y: 99 };
      expect(p.x).toBeGreaterThanOrEqual(-1e-9);
      expect(p.y).toBeGreaterThanOrEqual(-1e-9);
      expect(p.x).toBeLessThanOrEqual(20 + 1e-9);
      expect(p.y).toBeLessThanOrEqual(20 + 1e-9);
    }
  });

  it('clamps a radius to half the shorter adjoining edge', () => {
    const s = createRect(0, 0, 300, 100);
    s.corners[1] = 500;
    const strokes = shapeStrokes(s);
    const c = strokes.find((k) => k.kind === 'bezier');
    expect(c && c.kind === 'bezier' && [c.p, c.q]).toEqual([{ x: 250, y: 0 }, { x: 300, y: 50 }]);
    expect(shapeCorners(s)[1].max).toBe(50);
  });

  it('works on polygons and reports the widgets', () => {
    const s = createPolygon(0, 0, 100, 6);
    s.corners = [30, 0, 30, 0, 30, 0];
    const kinds = shapeStrokes(s).map((k) => k.kind);
    expect(kinds.filter((k) => k === 'bezier')).toHaveLength(3);
    expect(shapeCorners(s).map((c) => c.r)).toEqual([30, 0, 30, 0, 30, 0]);
    expect(shapeCorners({ ...s, sides: 3, corners: [1, 2, 3] }).map((c) => c.r)).toEqual([1, 2, 3]);
  });

  it('rounds and sharpens a path anchor', () => {
    const p = createPath([{ p: { x: 0, y: 0 }, hIn: null, hOut: null }, { p: { x: 100, y: 0 }, hIn: null, hOut: null }, { p: { x: 100, y: 100 }, hIn: null, hOut: null }], true);
    roundPathCorner(p, 0, 25);
    expect(p.anchors[0]).toEqual({ p: { x: 0, y: 0 }, // The incoming handle points at the previous anchor's outgoing handle (the diagonal).
hOut: { x: 25, y: 0 }, hIn: { x: 17.67766952966369, y: 17.67766952966369 } });
    expect(shapeCorners(p)[0].max).toBe(0); // already curved: not offered as a sharp corner
    roundPathCorner(p, 0, 0);
    expect(p.anchors[0].hIn).toBeNull();
  });

  it('a rounded shape still tiles the artboard exactly', () => {
    const doc = defaultDocument();
    const s = createRect(200, 200, 600, 600);
    s.corners = [120, 0, 200, 60];
    doc.shapes.push(s);
    const arr = buildDocArrangement(doc);
    const total = arr.faces.reduce((sum, f) => sum + Math.abs(f.area), 0);
    expect(total).toBeCloseTo(1_000_000, 6);
  });
});
