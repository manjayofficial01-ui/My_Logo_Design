import { type CornerRadius, cleanRoundedLoop } from './corners';
import { type Pt, type Rect, add, clamp, cross, dist, dot, len, mul, rectContains, rectOverlap, sub } from './math';
import { type Cubic, cubicArea, cubicFlatten, cubicLineRoots, cubicPoint } from './bezier';
import { arcCircle, arcParam, angleParam } from './stroke';
import { ARC, BEZIER, LINE } from './types';
import type { Arrangement, Face, SegKind } from './types';

/** The cubic described by half-edge `h`, running from its start vertex to its end vertex. */
export function heCubic(a: Arrangement, h: number): Cubic {
  return {
    p: a.verts[a.heFrom[h]],
    c1: { x: a.heC1[2 * h], y: a.heC1[2 * h + 1] },
    c2: { x: a.heC2[2 * h], y: a.heC2[2 * h + 1] },
    q: a.verts[a.heTo[h]],
  };
}

/**
 * Half-edge traversal rule: from the end vertex of `h`, take the outgoing edge
 * immediately clockwise from h's twin. This keeps the face on the left of the
 * walk, so bounded faces come out with positive signed area.
 */
export function nextEdge(a: Arrangement, h: number): number {
  const list = a.out[a.heTo[h]];
  const n = list.length;
  return list[(a.outPos[h ^ 1] - 1 + n) % n];
}

/** Signed area of a closed loop of lines, arcs and cubics (shoelace + segment areas). */
export function faceArea(a: Arrangement, loop: number[]): number {
  let s = 0;
  for (const h of loop) {
    const p = a.verts[a.heFrom[h]];
    const q = a.verts[a.heTo[h]];
    if (a.heKind[h] === BEZIER) {
      s += cubicArea(heCubic(a, h));
      continue;
    }
    s += cross(p, q) / 2;
    if (a.heKind[h] === ARC) {
      const sw = a.heSweep[h];
      const r = arcCircle(p, q, sw).r;
      s += (r * r / 2) * (sw - Math.sin(sw));
    }
  }
  return s;
}

export function loopBBox(a: Arrangement, loop: number[]): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const take = (p: Pt) => {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  };
  for (const h of loop) {
    const p = a.verts[a.heFrom[h]];
    const q = a.verts[a.heTo[h]];
    take(p);
    take(q);
    if (a.heKind[h] === ARC) {
      const c = arcCircle(p, q, a.heSweep[h]);
      for (let k = 0; k < 4; k++) {
        const ang = (k * Math.PI) / 2;
        if (angleParam(c, ang) === null) continue;
        take({ x: c.c.x + c.r * Math.cos(ang), y: c.c.y + c.r * Math.sin(ang) });
      }
    } else if (a.heKind[h] === BEZIER) {
      const b = heCubic(a, h);
      take(b.c1);
      take(b.c2);
    }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const fmt = (v: number): string => {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) ? '0' : String(r);
};

/** A segment expressed as plain geometry, so runs of edges can be merged for export. */
export interface Seg {
  kind: SegKind;
  p: Pt;
  q: Pt;
  sweep: number;
  c1: Pt | null;
  c2: Pt | null;
}

export function loopSegments(a: Arrangement, loop: number[]): Seg[] {
  return loop.map((h) =>
    a.heKind[h] === BEZIER
      ? (() => {
          const b = heCubic(a, h);
          return { kind: BEZIER, p: b.p, q: b.q, sweep: 0, c1: b.c1, c2: b.c2 };
        })()
      : { kind: a.heKind[h] as SegKind, p: a.verts[a.heFrom[h]], q: a.verts[a.heTo[h]], sweep: a.heSweep[h], c1: null, c2: null },
  );
}

function canMerge(x: Seg, y: Seg): boolean {
  if (x.kind !== y.kind) return false;
  if (x.kind === BEZIER) return false;
  if (x.kind === LINE) {
    const u = sub(x.q, x.p);
    const v = sub(y.q, y.p);
    return Math.abs(cross(u, v)) <= 1e-6 * len(u) * len(v) && dot(u, v) > 0;
  }
  if (Math.sign(x.sweep) !== Math.sign(y.sweep)) return false;
  if (Math.abs(x.sweep + y.sweep) >= Math.PI * 2 - 1e-9) return false;
  const cx = arcCircle(x.p, x.q, x.sweep);
  const cy = arcCircle(y.p, y.q, y.sweep);
  return dist(cx.c, cy.c) <= 1e-5 && Math.abs(cx.r - cy.r) <= 1e-5;
}

/**
 * Collapses collinear line runs and co-circular arc runs, giving exported
 * shapes the minimum number of anchors (a straight edge across ten cells
 * becomes one segment instead of ten).
 */
export function simplifySegments(segs: Seg[]): Seg[] {
  if (segs.length < 2) return segs;
  const out: Seg[] = [];
  for (const s of segs) {
    const prev = out[out.length - 1];
    if (prev && canMerge(prev, s)) out[out.length - 1] = { kind: s.kind, p: prev.p, q: s.q, sweep: prev.sweep + s.sweep, c1: null, c2: null };
    else out.push(s);
  }
  // A run may continue from the last segment into the first.
  while (out.length > 1 && canMerge(out[out.length - 1], out[0])) {
    const last = out.pop() as Seg;
    const first = out.shift() as Seg;
    out.unshift({ kind: first.kind, p: last.p, q: first.q, sweep: last.sweep + first.sweep, c1: null, c2: null });
  }
  if (out.length === 1 && out[0].kind === LINE && dist(out[0].p, out[0].q) < 1e-6) return [];
  return out;
}

export function segmentsPath(segs: Seg[]): string {
  let d = '';
  for (let i = 0; i < segs.length; i++) {
    const { p, q } = segs[i];
    if (i === 0) d += `M${fmt(p.x)} ${fmt(p.y)}`;
    if (segs[i].kind === LINE) d += `L${fmt(q.x)} ${fmt(q.y)}`;
    else if (segs[i].kind === BEZIER) d += `C${fmt(segs[i].c1!.x)} ${fmt(segs[i].c1!.y)} ${fmt(segs[i].c2!.x)} ${fmt(segs[i].c2!.y)} ${fmt(q.x)} ${fmt(q.y)}`;
    else {
      const sw = segs[i].sweep;
      const r = arcCircle(p, q, sw).r;
      d += `A${fmt(r)} ${fmt(r)} 0 ${Math.abs(sw) > Math.PI ? 1 : 0} ${sw > 0 ? 1 : 0} ${fmt(q.x)} ${fmt(q.y)}`;
    }
  }
  return d + 'Z';
}

/** Open path data for a chain of segments (no closing Z). */
export function openSegmentsPath(segs: Seg[]): string {
  const d = segmentsPath(segs);
  return d.endsWith('Z') ? d.slice(0, -1) : d;
}

export function loopPath(a: Arrangement, loop: number[]): string {
  return segmentsPath(loopSegments(a, loop));
}

/** Export-grade segments for a traced loop. */
export function cleanSegments(a: Arrangement, loop: number[]): Seg[] {
  return simplifySegments(loopSegments(a, loop));
}

/** Removes out-and-back spikes (dangling edges) from a traced loop. */
export function stripSpikes(loop: number[]): number[] {
  const out: number[] = [];
  for (const h of loop) {
    if (out.length && out[out.length - 1] === (h ^ 1)) out.pop();
    else out.push(h);
  }
  return out;
}

const RAYS: Pt[] = Array.from({ length: 8 }, (_, i) => {
  const ang = 0.3 + (i * Math.PI) / 4;
  return { x: Math.cos(ang), y: Math.sin(ang) };
});

interface Crossing {
  count: number;
  uncertain: boolean;
}

function rayCrossings(a: Arrangement, loop: number[], p: Pt, dir: Pt): Crossing {
  let count = 0;
  let uncertain = false;
  const T = 1e-9;
  for (const h of loop) {
    const A = a.verts[a.heFrom[h]];
    const B = a.verts[a.heTo[h]];
    if (a.heKind[h] === LINE) {
      const u = sub(B, A);
      const w = sub(A, p);
      const denom = cross(dir, u);
      if (Math.abs(denom) <= T * len(u)) {
        if (Math.abs(cross(w, dir)) <= T * len(w)) uncertain = true;
        continue;
      }
      const t = cross(w, u) / denom;
      if (t <= 0) {
        if (t >= -T) uncertain = true;
        continue;
      }
      const s = cross(w, dir) / denom;
      if (s < -T || s > 1 + T) continue;
      if (s < T || s > 1 - T) uncertain = true;
      count++;
    } else if (a.heKind[h] === ARC) {
      const c = arcCircle(A, B, a.heSweep[h]);
      const f = sub(p, c.c);
      const Bq = 2 * dot(f, dir);
      const Cq = dot(f, f) - c.r * c.r;
      let disc = Bq * Bq - 4 * Cq;
      const tol = 8 * 1e-6 * c.r;
      if (disc < 0) {
        if (disc < -tol) continue;
        disc = 0;
        uncertain = true;
      } else if (disc < tol) {
        uncertain = true;
      }
      const sq = Math.sqrt(disc);
      for (const t of [(-Bq - sq) / 2, (-Bq + sq) / 2]) {
        if (t <= 0) {
          if (t >= -T) uncertain = true;
          continue;
        }
        const s = arcParam(c, add(p, mul(dir, t)), 1e-6);
        if (s === null) continue;
        if (s < T || s > 1 - T) uncertain = true;
        count++;
      }
    } else {
      const b = heCubic(a, h);
      const r = cubicLineRoots(b, dir, p);
      if (r.tangent) {
        // A touch point must not count as a crossing; let another ray decide.
        uncertain = true;
        continue;
      }
      for (const t of r.roots) {
        if (t <= T || t >= 1 - T) {
          uncertain = true;
          continue;
        }
        const s = dot(sub(cubicPoint(b, t), p), dir);
        if (s <= T) {
          if (s >= -T) uncertain = true;
          continue;
        }
        count++;
      }
    }
  }
  return { count, uncertain };
}

/** Even-odd point-in-loop test with ray retries whenever a crossing is degenerate. */
export function insideLoop(a: Arrangement, loop: number[], p: Pt): boolean {
  let votes = 0;
  for (const dir of RAYS) {
    const r = rayCrossings(a, loop, p, dir);
    if (!r.uncertain) return r.count % 2 === 1;
    if (r.count % 2 === 1) votes++;
  }
  return votes * 2 > RAYS.length;
}

export function pointInFace(a: Arrangement, f: Face, p: Pt): boolean {
  if (!rectContains(f.bbox, p, 1e-6)) return false;
  if (!insideLoop(a, f.loop, p)) return false;
  for (const g of f.holes) if (insideLoop(a, a.faces[g].loop, p)) return false;
  return true;
}

function pointEdgeDistance(a: Arrangement, h: number, p: Pt): number {
  const A = a.verts[a.heFrom[h]];
  const B = a.verts[a.heTo[h]];
  if (a.heKind[h] === LINE) {
    const ab = sub(B, A);
    const t = clamp(dot(sub(p, A), ab) / dot(ab, ab), 0, 1);
    return dist(p, add(A, mul(ab, t)));
  }
  if (a.heKind[h] === BEZIER) {
    const pts = cubicFlatten(heCubic(a, h), 8);
    let d = Infinity;
    for (let i = 0; i + 1 < pts.length; i++) {
      const ab = sub(pts[i + 1], pts[i]);
      const t = clamp(dot(sub(p, pts[i]), ab) / (dot(ab, ab) || 1), 0, 1);
      d = Math.min(d, dist(p, add(pts[i], mul(ab, t))));
    }
    return d;
  }
  const c = arcCircle(A, B, a.heSweep[h]);
  if (angleParam(c, Math.atan2(p.y - c.c.y, p.x - c.c.x)) !== null) return Math.abs(dist(p, c.c) - c.r);
  return Math.min(dist(p, A), dist(p, B));
}

function boundaryDistance(a: Arrangement, f: Face, p: Pt): number {
  let d = Infinity;
  for (const h of f.loop) d = Math.min(d, pointEdgeDistance(a, h, p));
  for (const g of f.holes) for (const h of a.faces[g].loop) d = Math.min(d, pointEdgeDistance(a, h, p));
  return d;
}

/**
 * Finds a point well inside the face (an approximation of its Chebyshev centre)
 * by sampling the bounding box and keeping the sample farthest from the edge.
 */
export function faceSeed(a: Arrangement, f: Face): Pt {
  const b = f.bbox;
  let best: Pt = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  let bestD = -1;
  const consider = (p: Pt): void => {
    if (!pointInFace(a, f, p)) return;
    const d = boundaryDistance(a, f, p);
    if (d > bestD) {
      bestD = d;
      best = p;
    }
  };
  for (const k of [4, 8]) {
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) consider({ x: b.x + ((i + 0.5) / k) * b.w, y: b.y + ((j + 0.5) / k) * b.h });
    if (bestD >= 0) break;
  }
  if (bestD < 0) return best;
  const centre = { ...best };
  const step = Math.min(b.w, b.h) / 8;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) consider({ x: centre.x + i * step, y: centre.y + j * step });
  return best;
}

/**
 * Traces the boundary of a union of faces: shared interior edges vanish, so
 * adjacent faces of one colour merge into a single seamless loop. Holes come
 * out as separate loops with negative area.
 */
export function mergeFaces(a: Arrangement, ids: Set<number>): number[][] {
  const H = a.heFrom.length;
  const boundary = new Uint8Array(H);
  for (let h = 0; h < H; h++) {
    const f = a.faceOf[h];
    if (f >= 0 && ids.has(f) && !ids.has(a.faceOf[h ^ 1])) boundary[h] = 1;
  }
  const seen = new Uint8Array(H);
  const loops: number[][] = [];
  for (let h = 0; h < H; h++) {
    if (!boundary[h] || seen[h]) continue;
    const loop: number[] = [];
    let cur = h;
    do {
      loop.push(cur);
      seen[cur] = 1;
      cur = nextBoundary(a, cur, boundary);
    } while (cur !== h && loop.length <= H);
    loops.push(stripSpikes(loop));
  }
  return loops;
}

function nextBoundary(a: Arrangement, h: number, boundary: Uint8Array): number {
  const list = a.out[a.heTo[h]];
  const n = list.length;
  const i = a.outPos[h ^ 1];
  for (let k = 1; k <= n; k++) {
    const c = list[(i - k + n) % n];
    if (boundary[c]) return c;
  }
  return h;
}

/**
 * Compound path for every face of one colour: "one clean shape per colour".
 * Faces nested inside another face of the same colour are absorbed, and
 * empty/differently coloured faces nested inside are emitted as holes.
 */
export function colorPath(a: Arrangement, ids: Set<number>, round?: { radiusOf: CornerRadius; same: (a: number, b: number) => boolean }): string {
  return colorLoops(a, ids, round)
    .map((segs) => segmentsPath(segs))
    .join('');
}

/** The loops behind `colorPath`, as geometry (used by the PDF/EPS/DXF writers). */
export function colorLoops(a: Arrangement, ids: Set<number>, round?: { radiusOf: CornerRadius; same: (a: number, b: number) => boolean }): Seg[][] {
  const loops = mergeFaces(a, ids);
  const trace = (loop: number[]): Seg[] => (round ? cleanRoundedLoop(a, loop, round.radiusOf, round.same) : cleanSegments(a, loop));
  const covered = (loop: number[]): boolean => {
    const fs = new Set(loop.map((h) => a.faceOf[h]));
    for (const f of fs) {
      if (!a.faces.some((o) => o.id !== f && ids.has(o.id) && o.holes.includes(f))) return false;
    }
    return fs.size > 0;
  };
  const parts: Seg[][] = [];
  for (const loop of loops) {
    if (covered(loop)) continue;
    const segs = trace(loop);
    if (segs.length) parts.push(segs);
  }
  const added = new Set<number>();
  for (const id of ids) {
    for (const g of a.faces[id].holes) {
      if (!ids.has(g) && !added.has(g)) {
        added.add(g);
        const segs = trace(a.faces[g].loop);
        if (segs.length) parts.push(segs);
      }
    }
  }
  return parts;
}

/** Every construction edge as geometry (the grid overlay), including the artboard border. */
export function edgeSegments(a: Arrangement): Seg[] {
  return a.edges.map((e) =>
    e.kind === BEZIER
      ? { kind: BEZIER, p: a.verts[e.u], q: a.verts[e.v], sweep: 0, c1: e.c1, c2: e.c2 }
      : { kind: e.kind, p: a.verts[e.u], q: a.verts[e.v], sweep: e.sweep, c1: null, c2: null },
  );
}

/** Interior sample points of a face: its seed plus a 4x4 grid inside its bounding box. */
export function interiorSamples(a: Arrangement, f: Face): Pt[] {
  const b = f.bbox;
  const pts: Pt[] = [f.seed];
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const p = { x: b.x + ((i + 0.5) / 4) * b.w, y: b.y + ((j + 0.5) / 4) * b.h };
      if (pointInFace(a, f, p)) pts.push(p);
    }
  }
  return pts;
}

/**
 * Carries cell styles from an old arrangement to a rebuilt one. Each new cell
 * takes the style covering most of it (a vote over interior sample points, so
 * a single sample landing exactly on an old edge cannot decide). Styles are
 * compared by identity, so callers must intern equal styles. Cells less than
 * MIN_COVERED inside the artwork stay empty, which keeps shapes from bloating
 * while still preserving features one cell wide.
 */
const MIN_COVERED = 0.3;

export function migrateFills<T>(oldArr: Arrangement, oldStyles: Map<number, T>, newArr: Arrangement): Map<number, T> {
  const filled: Array<{ f: Face; style: T }> = [];
  for (const [id, style] of oldStyles) filled.push({ f: oldArr.faces[id], style });
  const result = new Map<number, T>();
  if (!filled.length) return result;
  for (const f of newArr.faces) {
    const candidates = filled.filter(({ f: o }) => rectOverlap(o.bbox, f.bbox, 1e-6));
    if (!candidates.length) continue;
    const pts = interiorSamples(newArr, f);
    const votes = new Map<T, number>();
    let seedStyle: T | undefined;
    let covered = 0;
    for (const p of pts) {
      const hit = candidates.find(({ f: o }) => rectContains(o.bbox, p, 1e-6) && pointInFace(oldArr, o, p));
      if (!hit) continue;
      covered++;
      votes.set(hit.style, (votes.get(hit.style) ?? 0) + 1);
      if (p === f.seed) seedStyle = hit.style;
    }
    if (!covered || covered / pts.length < MIN_COVERED) continue;
    let best: T | undefined;
    let bestN = 0;
    for (const [style, n] of votes) {
      if (n > bestN || (n === bestN && style === seedStyle)) {
        bestN = n;
        best = style;
      }
    }
    if (best !== undefined) result.set(f.id, best);
  }
  return result;
}

/** Links disconnected components: a face nested inside another becomes its hole. */
export function computeNesting(a: Arrangement): void {
  const n = a.verts.length;
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (const e of a.edges) {
    const rx = find(e.u);
    const ry = find(e.v);
    if (rx !== ry) parent[rx] = ry;
  }
  const comp = a.faces.map((f) => find(a.heFrom[f.loop[0]]));
  if (new Set(comp).size <= 1) return;
  const m = a.faces.length;
  const loopArea = a.faces.map((f) => f.area);
  const rel: Uint8Array[] = Array.from({ length: m }, () => new Uint8Array(m));
  // Seeds are provisional here (they may sit inside a nested face), so only
  // trust them in the direction a container can exist: its loop must be larger.
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < m; j++) {
      if (i === j || comp[i] === comp[j] || loopArea[i] <= loopArea[j] + 1e-6) continue;
      const seed = a.faces[j].seed;
      if (rectContains(a.faces[i].bbox, seed) && insideLoop(a, a.faces[i].loop, seed)) rel[i][j] = 1;
    }
  }
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < m; j++) {
      if (!rel[i][j]) continue;
      let direct = true;
      for (let k = 0; k < m; k++) {
        if (k !== i && k !== j && rel[k][j] && rel[i][k]) {
          direct = false;
          break;
        }
      }
      if (direct) a.faces[i].holes.push(j);
    }
  }
  // Effective area = loop area minus the full loop area of each direct hole
  // (deeper nested faces are already accounted for at their own level).
  for (let i = 0; i < m; i++) {
    let s = loopArea[i];
    for (const g of a.faces[i].holes) s -= loopArea[g];
    a.faces[i].area = s;
  }
}
