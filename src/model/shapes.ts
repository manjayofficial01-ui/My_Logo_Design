import { type Pt, type Rect, dist } from '../engine/math';
import { type Cubic, ellipseToCubics } from '../engine/bezier';
import { type Stroke, strokeBBox, strokeDistance, strokePoint } from '../engine/stroke';
import { INK, uid } from './consts';

/**
 * Custom vector objects drawn by the user. Every shape is kept in its
 * parametric form so it stays editable, and contributes its outline to the
 * arrangement, where it cuts the cells it crosses.
 */

export interface Anchor {
  p: Pt;
  /** Control point of the segment arriving at this anchor (null = straight). */
  hIn: Pt | null;
  /** Control point of the segment leaving this anchor (null = straight). */
  hOut: Pt | null;
}

export interface StrokeStyle {
  color: string;
  /** In artboard units (artboard = 1000). 0 hides the outline; the shape still cuts cells. */
  width: number;
}

export const DEFAULT_STROKE: StrokeStyle = { color: INK, width: 2 };

interface ShapeBase {
  id: string;
  name: string;
  style: StrokeStyle;
  visible: boolean;
}

export interface LineShape extends ShapeBase {
  kind: 'line';
  p: Pt;
  q: Pt;
}

/** Axis-aligned box, optionally rotated around its centre. */
export interface RectShape extends ShapeBase {
  kind: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  /** Rounding radius of each corner, in order top-left, top-right, bottom-right, bottom-left. */
  corners: number[];
}

export interface EllipseShape extends ShapeBase {
  kind: 'ellipse';
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  rotation: number;
}

/** Regular polygon; `rotation` is the angle (degrees) of the first vertex from the +x axis. */
export interface PolygonShape extends ShapeBase {
  kind: 'polygon';
  cx: number;
  cy: number;
  r: number;
  sides: number;
  rotation: number;
  /** Rounding radius of each vertex, in drawing order. */
  corners: number[];
}

export interface PathShape extends ShapeBase {
  kind: 'path';
  anchors: Anchor[];
  closed: boolean;
}

export type Shape = LineShape | RectShape | EllipseShape | PolygonShape | PathShape;
export type ShapeKind = Shape['kind'];
export type { Cubic };

export const SHAPE_LABEL: Record<ShapeKind, string> = {
  line: 'Line',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  polygon: 'Polygon',
  path: 'Pen path',
};

export const MIN_SIDES = 3;
export const MAX_SIDES = 12;

const rotateAround = (p: Pt, c: Pt, deg: number): Pt => {
  if (!deg) return { x: p.x, y: p.y };
  const a = (deg * Math.PI) / 180;
  const cs = Math.cos(a);
  const sn = Math.sin(a);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
};

const scaleAbout = (p: Pt, o: Pt, k: number, ky = k): Pt => ({ x: o.x + (p.x - o.x) * k, y: o.y + (p.y - o.y) * ky });

// ---- constructors ---------------------------------------------------------

const base = (name: string, style: StrokeStyle) => ({ id: uid(), name, style: { ...style }, visible: true });

export const createLine = (p: Pt, q: Pt, style = DEFAULT_STROKE): LineShape => ({ ...base('Line', style), kind: 'line', p: { ...p }, q: { ...q } });

export const createRect = (x: number, y: number, w: number, h: number, style = DEFAULT_STROKE): RectShape => ({
  ...base(w === h ? 'Square' : 'Rectangle', style),
  kind: 'rect',
  x: Math.min(x, x + w),
  y: Math.min(y, y + h),
  w: Math.abs(w),
  h: Math.abs(h),
  rotation: 0,
  corners: [0, 0, 0, 0],
});

export const createEllipse = (cx: number, cy: number, rx: number, ry: number, style = DEFAULT_STROKE): EllipseShape => ({
  ...base(Math.abs(rx - ry) < 1e-9 ? 'Circle' : 'Ellipse', style),
  kind: 'ellipse',
  cx,
  cy,
  rx: Math.abs(rx),
  ry: Math.abs(ry),
  rotation: 0,
});

export const createPolygon = (cx: number, cy: number, r: number, sides: number, rotation = -90, style = DEFAULT_STROKE): PolygonShape => ({
  ...base('Polygon', style),
  kind: 'polygon',
  cx,
  cy,
  r: Math.abs(r),
  sides: Math.round(sides),
  rotation,
  corners: Array(Math.max(MIN_SIDES, Math.round(sides))).fill(0),
});

export const createPath = (anchors: Anchor[], closed = false, style = DEFAULT_STROKE): PathShape => ({
  ...base('Pen path', style),
  kind: 'path',
  anchors: anchors.map((a) => ({ p: { ...a.p }, hIn: a.hIn ? { ...a.hIn } : null, hOut: a.hOut ? { ...a.hOut } : null })),
  closed,
});

// ---- geometry ------------------------------------------------------------

export const rectCenter = (s: RectShape): Pt => ({ x: s.x + s.w / 2, y: s.y + s.h / 2 });

export const rectCorners = (s: RectShape): Pt[] => {
  const c = rectCenter(s);
  return [
    { x: s.x, y: s.y },
    { x: s.x + s.w, y: s.y },
    { x: s.x + s.w, y: s.y + s.h },
    { x: s.x, y: s.y + s.h },
  ].map((p) => rotateAround(p, c, s.rotation));
};

export const polygonVerts = (s: PolygonShape): Pt[] =>
  Array.from({ length: Math.max(3, s.sides) }, (_, i) => {
    const a = (s.rotation * Math.PI) / 180 + (i * 2 * Math.PI) / s.sides;
    return { x: s.cx + s.r * Math.cos(a), y: s.cy + s.r * Math.sin(a) };
  });

/** The cubic of the segment from anchor `a` to anchor `b` (control points on the anchors = straight). */
export function segmentCubic(a: Anchor, b: Anchor): Cubic {
  return { p: a.p, c1: a.hOut ?? a.p, c2: b.hIn ?? b.p, q: b.p };
}

export const isStraight = (c: Cubic): boolean => dist(c.p, c.c1) < 1e-9 && dist(c.q, c.c2) < 1e-9;

/** Every segment of a path, in drawing order (including the closing one). */
export function pathSegments(path: PathShape): Cubic[] {
  const n = path.anchors.length;
  const out: Cubic[] = [];
  for (let i = 0; i + 1 < n; i++) out.push(segmentCubic(path.anchors[i], path.anchors[i + 1]));
  if (path.closed && n > 2) out.push(segmentCubic(path.anchors[n - 1], path.anchors[0]));
  return out;
}

/** Largest radius a corner between `prev` and `next` can take: half the shorter adjoining edge. */
const cornerLimit = (prev: Pt, corner: Pt, next: Pt): number => Math.min(dist(prev, corner), dist(corner, next)) / 2;

const towards = (from: Pt, to: Pt, d: number): Pt => {
  const l = dist(from, to);
  return l < 1e-9 ? { x: from.x, y: from.y } : { x: from.x + ((to.x - from.x) * d) / l, y: from.y + ((to.y - from.y) * d) / l };
};

/**
 * Outline of a closed polygon whose corners may be rounded. A rounded corner
 * becomes a cubic whose control points pull two thirds towards the corner.
 */
export function roundedStrokes(v: Pt[], radii: number[]): Stroke[] {
  const n = v.length;
  const start: Pt[] = [];
  const end: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const c = v[i];
    const r = Math.min(Math.max(radii[i] ?? 0, 0), cornerLimit(v[(i + n - 1) % n], c, v[(i + 1) % n]));
    start[i] = r > 1e-6 ? towards(c, v[(i + n - 1) % n], r) : c;
    end[i] = r > 1e-6 ? towards(c, v[(i + 1) % n], r) : c;
  }
  const out: Stroke[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (dist(end[i], start[j]) > 1e-9) out.push({ kind: 'line', p: end[i], q: start[j] });
    const k = (2 / 3) * dist(start[j], v[j]);
    const a = towards(start[j], v[j], k);
    const b = towards(end[j], v[j], k);
    if (dist(a, start[j]) > 1e-9 || dist(b, end[j]) > 1e-9) out.push({ kind: 'bezier', p: start[j], c1: a, c2: b, q: end[j] });
  }
  return out;
}

/** Corner widgets of a shape: position, current radius and the largest radius it can take (0 = not roundable). */
export function shapeCorners(shape: Shape): { p: Pt; r: number; max: number }[] {
  if (shape.kind === 'rect' || shape.kind === 'polygon') {
    const v = shape.kind === 'rect' ? rectCorners(shape) : polygonVerts(shape);
    return v.map((c, i) => {
      const max = cornerLimit(v[(i + v.length - 1) % v.length], c, v[(i + 1) % v.length]);
      return { p: c, r: Math.min(shape.corners?.[i] ?? 0, max), max };
    });
  }
  if (shape.kind === 'path' && shape.anchors.length > 2) {
    const a = shape.anchors;
    const n = a.length;
    return a.map((c, i) => {
      const prev = shape.closed || i > 0 ? a[(i + n - 1) % n] : null;
      const next = shape.closed || i < n - 1 ? a[(i + 1) % n] : null;
      const roundable = !c.hIn && !c.hOut && !!prev && !!next;
      return { p: c.p, r: c.hIn || c.hOut ? 1 : 0, max: roundable ? cornerLimit(prev.p, c.p, next.p) : 0 };
    });
  }
  return [];
}

/** Rounds a path anchor by pulling symmetric handles along its adjoining segments. */
export function roundPathCorner(path: PathShape, i: number, radius: number): void {
  const a = path.anchors[i];
  const n = path.anchors.length;
  const prev = path.closed || i > 0 ? path.anchors[(i + n - 1) % n] : null;
  const next = path.closed || i < n - 1 ? path.anchors[(i + 1) % n] : null;
  if (!a || !prev || !next) return;
  const r = Math.min(Math.max(radius, 0), cornerLimit(prev.p, a.p, next.p));
  if (r <= 1e-6) {
    a.hIn = null;
    a.hOut = null;
    return;
  }
  a.hIn = towards(a.p, prev.hOut ?? prev.p, r);
  a.hOut = towards(a.p, next.hIn ?? next.p, r);
}

/** Keeps `corners` the right length for `count` corners, dropping anything that is not a positive number. */
export const fitCorners = (corners: number[] | undefined, count: number): number[] =>
  Array.from({ length: count }, (_, i) => (typeof corners?.[i] === 'number' && corners[i] > 0 && Number.isFinite(corners[i]) ? corners[i] : 0));

export function shapeStrokes(shape: Shape): Stroke[] {
  switch (shape.kind) {
    case 'line':
      return dist(shape.p, shape.q) < 1e-9 ? [] : [{ kind: 'line', p: shape.p, q: shape.q }];
    case 'rect': {
      return roundedStrokes(rectCorners(shape), shape.corners ?? []);
    }
    case 'ellipse': {
      if (shape.rx < 1e-9 || shape.ry < 1e-9) return [];
      // A true circle is exact as two arcs; any other ellipse is four cubics.
      if (Math.abs(shape.rx - shape.ry) < 1e-9) {
        const r = shape.rx;
        return [
          { kind: 'arc', p: { x: shape.cx - r, y: shape.cy }, q: { x: shape.cx + r, y: shape.cy }, sweep: Math.PI },
          { kind: 'arc', p: { x: shape.cx + r, y: shape.cy }, q: { x: shape.cx - r, y: shape.cy }, sweep: Math.PI },
        ];
      }
      return ellipseToCubics(shape.cx, shape.cy, shape.rx, shape.ry, (shape.rotation * Math.PI) / 180).map((c) => ({ kind: 'bezier' as const, ...c }));
    }
    case 'polygon': {
      return roundedStrokes(polygonVerts(shape), shape.corners ?? []);
    }
    case 'path':
      return pathSegments(shape)
        .filter((c) => !(isStraight(c) && dist(c.p, c.q) < 1e-9))
        .map((c) => (isStraight(c) ? { kind: 'line' as const, p: c.p, q: c.q } : { kind: 'bezier' as const, p: c.p, c1: c.c1, c2: c.c2, q: c.q }));
  }
}

export const isClosedShape = (shape: Shape): boolean => shape.kind !== 'line' && (shape.kind !== 'path' || shape.closed);

/** Flattened outline, for containment tests of closed shapes. */
export function shapeOutline(shape: Shape): Pt[] {
  const pts: Pt[] = [];
  for (const s of shapeStrokes(shape)) {
    if (s.kind === 'line') pts.push(s.p);
    else {
      const n = s.kind === 'arc' ? 24 : 16;
      for (let i = 0; i < n; i++) pts.push(strokePoint(s, i / n));
    }
  }
  return pts;
}

export function pointInPolygon(poly: Pt[], p: Pt): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function pointInShape(shape: Shape, p: Pt): boolean {
  if (!isClosedShape(shape)) return false;
  const box = shapeBBox(shape);
  if (p.x < box.x || p.x > box.x + box.w || p.y < box.y || p.y > box.y + box.h) return false;
  return pointInPolygon(shapeOutline(shape), p);
}

export function shapeBBox(shape: Shape): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const s of shapeStrokes(shape)) {
    const b = strokeBBox(s);
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  if (!Number.isFinite(x0)) {
    const c = shapeCenter(shape);
    return { x: c.x, y: c.y, w: 0, h: 0 };
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function shapeCenter(shape: Shape): Pt {
  switch (shape.kind) {
    case 'line':
      return { x: (shape.p.x + shape.q.x) / 2, y: (shape.p.y + shape.q.y) / 2 };
    case 'rect':
      return rectCenter(shape);
    case 'ellipse':
    case 'polygon':
      return { x: shape.cx, y: shape.cy };
    case 'path': {
      const b = shapeBBox(shape);
      return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    }
  }
}

/** Distance from a point to the shape's outline (0 when inside a closed shape). */
export function shapeDistance(shape: Shape, p: Pt): number {
  if (pointInShape(shape, p)) return 0;
  let d = Infinity;
  for (const s of shapeStrokes(shape)) d = Math.min(d, strokeDistance(s, p));
  return d;
}

/** Position along the outline in [0, 1), used to place a point on a shape's border. */
export function shapePerimeterPoint(shape: Shape, u: number): Pt {
  const strokes = shapeStrokes(shape);
  if (!strokes.length) return shapeCenter(shape);
  const i = Math.min(strokes.length - 1, Math.floor(u * strokes.length));
  return strokePoint(strokes[i], u * strokes.length - i);
}

// ---- transforms ----------------------------------------------------------

export function translateShape(shape: Shape, dx: number, dy: number): void {
  const mv = (p: Pt): Pt => ({ x: p.x + dx, y: p.y + dy });
  switch (shape.kind) {
    case 'line':
      shape.p = mv(shape.p);
      shape.q = mv(shape.q);
      break;
    case 'rect':
      shape.x += dx;
      shape.y += dy;
      break;
    case 'ellipse':
    case 'polygon':
      shape.cx += dx;
      shape.cy += dy;
      break;
    case 'path':
      for (const a of shape.anchors) {
        a.p = mv(a.p);
        if (a.hIn) a.hIn = mv(a.hIn);
        if (a.hOut) a.hOut = mv(a.hOut);
      }
      break;
  }
}

/** Scales the shape around `o` (uniform, or per axis when `ky` is given). */
export function scaleShape(shape: Shape, k: number, o: Pt, ky = k): void {
  if (!(k > 0) || !(ky > 0)) return;
  const sc = (p: Pt): Pt => scaleAbout(p, o, k, ky);
  switch (shape.kind) {
    case 'line':
      shape.p = sc(shape.p);
      shape.q = sc(shape.q);
      break;
    case 'rect': {
      if (shape.rotation !== 0 || k !== ky) {
        // Keep rotated boxes and non-uniform changes uniform around the opposite corner.
        const c = sc(rectCenter(shape));
        const kk = Math.sqrt(k * ky);
        shape.corners = (shape.corners ?? []).map((r) => r * kk);
        shape.w *= kk;
        shape.h *= kk;
        shape.x = c.x - shape.w / 2;
        shape.y = c.y - shape.h / 2;
        return;
      }
      const c = sc(rectCenter(shape));
      shape.corners = (shape.corners ?? []).map((r) => r * k);
      shape.w *= k;
      shape.h *= ky;
      shape.x = c.x - shape.w / 2;
      shape.y = c.y - shape.h / 2;
      break;
    }
    case 'ellipse': {
      const c = sc({ x: shape.cx, y: shape.cy });
      shape.cx = c.x;
      shape.cy = c.y;
      const kk = shape.rotation !== 0 || k !== ky ? Math.sqrt(k * ky) : k;
      shape.rx *= kk;
      shape.ry *= kk;
      break;
    }
    case 'polygon': {
      const c = sc({ x: shape.cx, y: shape.cy });
      shape.cx = c.x;
      shape.cy = c.y;
      shape.r *= Math.sqrt(k * ky);
      shape.corners = (shape.corners ?? []).map((r) => r * Math.sqrt(k * ky));
      break;
    }
    case 'path':
      for (const a of shape.anchors) {
        a.p = sc(a.p);
        if (a.hIn) a.hIn = sc(a.hIn);
        if (a.hOut) a.hOut = sc(a.hOut);
      }
      break;
  }
}

export function rotateShape(shape: Shape, deg: number): void {
  const c = shapeCenter(shape);
  const mv = (p: Pt): Pt => rotateAround(p, c, deg);
  switch (shape.kind) {
    case 'line':
      shape.p = mv(shape.p);
      shape.q = mv(shape.q);
      break;
    case 'rect':
    case 'ellipse':
      shape.rotation += deg;
      break;
    case 'polygon':
      shape.rotation += deg;
      break;
    case 'path':
      for (const a of shape.anchors) {
        a.p = mv(a.p);
        if (a.hIn) a.hIn = mv(a.hIn);
        if (a.hOut) a.hOut = mv(a.hOut);
      }
      break;
  }
}

export function cloneShape<T extends Shape>(shape: T): T {
  return JSON.parse(JSON.stringify(shape)) as T;
}
