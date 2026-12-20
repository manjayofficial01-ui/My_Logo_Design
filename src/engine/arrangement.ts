import { type Pt, type Rect, EPS, TAU, cross, dist, len, norm, rectContains } from './math';
import { cubicDeriv, cubicPoint } from './bezier';
import { type Stroke, arcCircle, circleAt, strokeLength } from './stroke';
import { computeSplits, cutStroke } from './split';
import { ARC, BEZIER, LINE } from './types';
import type { Arrangement, Edge, Face } from './types';
import { computeNesting, faceArea, faceSeed, heCubic, loopBBox, loopPath, nextEdge } from './region';

/** Faces smaller than this (in square units) are treated as numerical slivers. */
const AREA_EPS = 1e-4;
const ANG_Q = 1e-9;

/** Snaps near-identical endpoints onto shared vertices using a spatial hash. */
class VertexIndex {
  private cells = new Map<string, number[]>();

  constructor(
    readonly verts: Pt[],
    private tol: number,
  ) {}

  get(p: Pt): number {
    const cx = Math.floor(p.x / this.tol);
    const cy = Math.floor(p.y / this.tol);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const cell = this.cells.get(`${cx + i},${cy + j}`);
        if (!cell) continue;
        for (const id of cell) if (dist(this.verts[id], p) <= this.tol) return id;
      }
    }
    const id = this.verts.length;
    this.verts.push(p);
    const k = `${cx},${cy}`;
    let cell = this.cells.get(k);
    if (!cell) this.cells.set(k, (cell = []));
    cell.push(id);
    return id;
  }
}

const quantAngle = (ang: number): number => {
  const n = norm(ang);
  return Math.round((n > TAU - 1e-9 ? 0 : n) / ANG_Q);
};

function faceKey(a: Arrangement, loop: number[]): string {
  return loop
    .map((h) => {
      let m: Pt;
      if (a.heKind[h] === BEZIER) m = cubicPoint(heCubic(a, h), 0.5);
      else {
        const p = a.verts[a.heFrom[h]];
        const q = a.verts[a.heTo[h]];
        m = a.heKind[h] === LINE ? { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } : circleAt(arcCircle(p, q, a.heSweep[h]), 0.5);
      }
      return `${Math.round(m.x * 1e6)},${Math.round(m.y * 1e6)}`;
    })
    .sort()
    .join('|');
}

function facePath(a: Arrangement, f: Face): string {
  return loopPath(a, f.loop) + f.holes.map((g) => loopPath(a, a.faces[g].loop)).join('');
}

function edgesPath(a: Arrangement): string {
  const f = (v: number): string => {
    const r = Math.round(v * 1e4) / 1e4;
    return Object.is(r, -0) ? '0' : String(r);
  };
  let d = '';
  for (const e of a.edges) {
    const p = a.verts[e.u];
    const q = a.verts[e.v];
    d += `M${f(p.x)} ${f(p.y)}`;
    if (e.kind === LINE) d += `L${f(q.x)} ${f(q.y)}`;
    else if (e.kind === BEZIER) d += `C${f(e.c1!.x)} ${f(e.c1!.y)} ${f(e.c2!.x)} ${f(e.c2!.y)} ${f(q.x)} ${f(q.y)}`;
    else {
      const r = arcCircle(p, q, e.sweep).r;
      d += `A${f(r)} ${f(r)} 0 ${Math.abs(e.sweep) > Math.PI ? 1 : 0} ${e.sweep > 0 ? 1 : 0} ${f(q.x)} ${f(q.y)}`;
    }
  }
  return d;
}

/**
 * Builds a planar arrangement from construction strokes and extracts every
 * bounded region ("cell") inside `bounds`.
 *
 *  1. cut strokes at all mutual intersections (lines, arcs and cubics)
 *  2. snap endpoints onto shared vertices, dedupe coincident pieces
 *  3. order half-edges around each vertex (ties broken by curvature)
 *  4. trace faces with the clockwise-next rule; keep positive-area faces
 *  5. compute seeds, nest disconnected components, build path data
 */
export function buildArrangement(strokes: Stroke[], bounds: Rect): Arrangement {
  const valid = strokes.filter((s) => strokeLength(s) > EPS && (s.kind !== 'arc' || Math.abs(s.sweep) > 1e-9));
  const splits = computeSplits(valid);
  const pieces: Stroke[] = [];
  for (let i = 0; i < valid.length; i++) cutStroke(valid[i], splits[i], pieces);

  const verts: Pt[] = [];
  const index = new VertexIndex(verts, EPS);
  const canonical: Edge[] = [];
  for (const pc of pieces) {
    const u = index.get(pc.p);
    const v = index.get(pc.q);
    if (u === v) continue;
    if (pc.kind === 'arc') {
      if (Math.abs(pc.sweep) * arcCircle(verts[u], verts[v], pc.sweep).r < EPS) continue;
      canonical.push(u < v ? { u, v, kind: ARC, sweep: pc.sweep, c1: null, c2: null } : { u: v, v: u, kind: ARC, sweep: -pc.sweep, c1: null, c2: null });
    } else if (pc.kind === 'bezier') {
      canonical.push(
        u < v
          ? { u, v, kind: BEZIER, sweep: 0, c1: { ...pc.c1 }, c2: { ...pc.c2 } }
          : { u: v, v: u, kind: BEZIER, sweep: 0, c1: { ...pc.c2 }, c2: { ...pc.c1 } },
      );
    } else {
      canonical.push(u < v ? { u, v, kind: LINE, sweep: 0, c1: null, c2: null } : { u: v, v: u, kind: LINE, sweep: 0, c1: null, c2: null });
    }
  }

  const groups = new Map<string, Edge[]>();
  for (const e of canonical) {
    const k = `${e.u},${e.v}`;
    const g = groups.get(k);
    if (g) g.push(e);
    else groups.set(k, [e]);
  }
  const edges: Edge[] = [];
  for (const g of groups.values()) {
    const kept: Edge[] = [];
    for (const e of g) {
      const dup = kept.some((k) => {
        if (k.kind !== e.kind) return false;
        if (e.kind === LINE) return true;
        if (e.kind === BEZIER) return dist(k.c1!, e.c1!) < 1e-5 && dist(k.c2!, e.c2!) < 1e-5;
        return Math.abs(k.sweep - e.sweep) * arcCircle(verts[e.u], verts[e.v], e.sweep).r < 1e-5;
      });
      if (!dup) kept.push(e);
    }
    edges.push(...kept);
  }

  const E = edges.length;
  const H = 2 * E;
  const heFrom = new Int32Array(H);
  const heTo = new Int32Array(H);
  const heKind = new Uint8Array(H);
  const heSweep = new Float64Array(H);
  const heC1 = new Float64Array(2 * H);
  const heC2 = new Float64Array(2 * H);
  for (let e = 0; e < E; e++) {
    const ed = edges[e];
    heFrom[2 * e] = ed.u;
    heTo[2 * e] = ed.v;
    heKind[2 * e] = ed.kind;
    heSweep[2 * e] = ed.sweep;
    heFrom[2 * e + 1] = ed.v;
    heTo[2 * e + 1] = ed.u;
    heKind[2 * e + 1] = ed.kind;
    heSweep[2 * e + 1] = -ed.sweep;
    if (ed.c1 && ed.c2) {
      heC1[4 * e] = ed.c1.x;
      heC1[4 * e + 1] = ed.c1.y;
      heC2[4 * e] = ed.c2.x;
      heC2[4 * e + 1] = ed.c2.y;
      heC1[4 * e + 2] = ed.c2.x;
      heC1[4 * e + 3] = ed.c2.y;
      heC2[4 * e + 2] = ed.c1.x;
      heC2[4 * e + 3] = ed.c1.y;
    }
  }
  const a: Arrangement = { verts, edges, faces: [], heFrom, heTo, heKind, heSweep, heC1, heC2, faceOf: new Int32Array(H).fill(-1), out: [], outPos: new Int32Array(H), gridPath: '' };

  const angKey = new Float64Array(H);
  const curv = new Float64Array(H);
  for (let h = 0; h < H; h++) {
    const p = verts[heFrom[h]];
    const q = verts[heTo[h]];
    if (heKind[h] === LINE) {
      angKey[h] = quantAngle(Math.atan2(q.y - p.y, q.x - p.x));
      curv[h] = 0;
    } else if (heKind[h] === BEZIER) {
      const b = heCubic(a, h);
      const { d1, d2 } = cubicDeriv(b, 0);
      const l1 = len(d1);
      // At a cusp-like start the first derivative vanishes; the second derivative gives the direction.
      const dir = l1 > 1e-12 ? d1 : d2;
      angKey[h] = quantAngle(Math.atan2(dir.y, dir.x));
      curv[h] = l1 > 1e-12 ? cross(d1, d2) / (l1 * l1 * l1) : 0;
    } else {
      const c = arcCircle(p, q, heSweep[h]);
      const sign = Math.sign(heSweep[h]);
      angKey[h] = quantAngle(Math.atan2(p.y - c.c.y, p.x - c.c.x) + (sign * Math.PI) / 2);
      curv[h] = sign / c.r;
    }
  }
  const buckets: number[][] = Array.from({ length: verts.length }, () => []);
  for (let h = 0; h < H; h++) buckets[heFrom[h]].push(h);
  a.out = buckets.map((list) => {
    list.sort((x, y) => angKey[x] - angKey[y] || curv[x] - curv[y] || x - y);
    list.forEach((h, i) => {
      a.outPos[h] = i;
    });
    return Int32Array.from(list);
  });

  const loopOf = new Int32Array(H).fill(-1);
  const loops: number[][] = [];
  for (let h = 0; h < H; h++) {
    if (loopOf[h] >= 0) continue;
    const loop: number[] = [];
    let cur = h;
    do {
      loop.push(cur);
      loopOf[cur] = loops.length;
      cur = nextEdge(a, cur);
    } while (cur !== h && loop.length < H);
    loops.push(loop);
  }

  const faces: Face[] = [];
  for (const loop of loops) {
    const area = faceArea(a, loop);
    if (area <= AREA_EPS) continue;
    let inside = true;
    for (const h of loop) {
      if (!rectContains(bounds, verts[heFrom[h]], EPS)) {
        inside = false;
        break;
      }
    }
    if (!inside) continue;
    const f: Face = { id: -1, key: faceKey(a, loop), loop, holes: [], path: '', bbox: loopBBox(a, loop), seed: { x: 0, y: 0 }, area };
    f.seed = faceSeed(a, f);
    // Vertices alone can sit on the artboard edge while an arc bulges past it;
    // the seed is strictly inside the face, so it detects such leaks.
    if (!rectContains(bounds, f.seed, 1e-9)) continue;
    const id = faces.length;
    f.id = id;
    for (const h of loop) a.faceOf[h] = id;
    faces.push(f);
  }
  a.faces = faces;

  computeNesting(a);
  for (const f of faces) if (f.holes.length) f.seed = faceSeed(a, f);
  for (const f of faces) f.path = facePath(a, f);
  a.gridPath = edgesPath(a);
  return a;
}
