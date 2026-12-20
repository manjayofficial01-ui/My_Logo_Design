import { type Pt, dist } from '../engine/math';
import type { Cubic } from '../engine/bezier';
import { type Seg, openSegmentsPath } from '../engine/region';
import { BEZIER } from '../engine/types';
import { isSmooth } from '../model/pen';
import { type PathShape, type Shape, pathSegments, shapeBBox, shapeCorners, shapeStrokes } from '../model/shapes';
import { strokesToSegs } from '../export/geometry';

/** Everything drawn in the selection/preview overlay above the artwork. */

const f = (v: number): number => Math.round(v * 100) / 100;
const cubicSeg = (c: Cubic): Seg => ({ kind: BEZIER, p: c.p, q: c.q, sweep: 0, c1: c.c1, c2: c.c2 });

export function clearOverlay(g: SVGGElement): void {
  g.innerHTML = '';
}

export function showLine(g: SVGGElement, a: Pt, b: Pt, scale: number): void {
  const r = 3.5 / scale;
  g.innerHTML =
    `<line class="ov-line" x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}"/>` +
    `<circle class="ov-dot" cx="${f(a.x)}" cy="${f(a.y)}" r="${r}"/>` +
    (dist(a, b) > 1e-9 ? `<circle class="ov-dot" cx="${f(b.x)}" cy="${f(b.y)}" r="${r}"/>` : '');
}

const snapMarkup = (p: Pt | null, scale: number): string => (p ? `<circle class="ov-dot" cx="${f(p.x)}" cy="${f(p.y)}" r="${4.5 / scale}"/>` : '');

/** Dashed outline of a shape while it is being drawn. */
export function showPreview(g: SVGGElement, segs: Seg[], scale: number, snapPt: Pt | null = null): void {
  if (!segs.length) {
    g.innerHTML = '';
    return;
  }
  const chain = openSegmentsPath(segs);
  const closed = dist(segs[0].p, segs[segs.length - 1].q) < 1e-9 && segs.length > 1;
  g.innerHTML = `<path class="${closed ? 'ov-path-closed' : 'ov-path'}" d="${closed ? chain + 'Z' : chain}"/>${snapMarkup(snapPt, scale)}`;
}

/** Corner widgets for Direct select: hollow circles at sharp corners, filled ones where the corner is already curved. */
function cornerWidgets(shape: Shape, scale: number): string {
  const r = 4 / scale;
  return shapeCorners(shape)
    .map((c) => `<circle class="ov-corner${c.r > 0 ? ' round' : ''}${c.max > 0 ? '' : ' fixed'}" cx="${f(c.p.x)}" cy="${f(c.p.y)}" r="${r}"/>`)
    .join('');
}

/** Selection outline plus a bounding box, the corner widgets, or the path's anchors. */
export function showSelection(g: SVGGElement, shape: Shape, scale: number, mode: 'box' | 'corners' | 'anchors'): void {
  let html = strokesToSegs(shapeStrokes(shape))
    .map((s) => `<path class="ov-path-closed" d="${openSegmentsPath([s])}"/>`)
    .join('');
  if (mode === 'corners') {
    html += cornerWidgets(shape, scale);
  } else if (mode === 'anchors' && shape.kind === 'path') {
    html += anchorsMarkup(shape, scale, -1) + cornerWidgets(shape, scale);
  } else {
    const b = shapeBBox(shape);
    const s = 4 / scale;
    html += `<rect class="ov-box" x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}"/>`;
    for (const [cx, cy] of [
      [b.x, b.y],
      [b.x + b.w, b.y],
      [b.x + b.w, b.y + b.h],
      [b.x, b.y + b.h],
    ]) {
      html += `<rect class="ov-handle" x="${f(cx - s)}" y="${f(cy - s)}" width="${f(2 * s)}" height="${f(2 * s)}"/>`;
    }
  }
  g.innerHTML = html;
}

/** Anchor squares (corners) and circles (smooth), with their handle arms. */
export function anchorsMarkup(path: PathShape, scale: number, active: number, hover: number = -1): string {
  const r = 3.5 / scale;
  const kr = 2.6 / scale;
  let html = '';
  for (const a of path.anchors) {
    for (const h of [a.hIn, a.hOut]) {
      if (!h) continue;
      html += `<line class="ov-arm" x1="${f(a.p.x)}" y1="${f(a.p.y)}" x2="${f(h.x)}" y2="${f(h.y)}"/><circle class="ov-knob" cx="${f(h.x)}" cy="${f(h.y)}" r="${kr}"/>`;
    }
  }
  path.anchors.forEach((a, i) => {
    const cls = `ov-anchor${i === active ? ' active' : ''}${i === hover ? ' hover' : ''}`;
    html += isSmooth(a)
      ? `<circle class="${cls}" cx="${f(a.p.x)}" cy="${f(a.p.y)}" r="${r}"/>`
      : `<rect class="${cls}" x="${f(a.p.x - r)}" y="${f(a.p.y - r)}" width="${f(2 * r)}" height="${f(2 * r)}"/>`;
  });
  return html;
}

export interface PenHover {
  anchor: number;
  mode: '' | 'close' | 'add' | 'remove';
}

/** Full pen feedback: the path so far, its anchors and the rubber band to the cursor. */
export function showPen(g: SVGGElement, path: PathShape | null, cursor: Pt | null, scale: number, drawing: boolean, hover: PenHover, snapPt: Pt | null = null): void {
  if (!path) {
    g.innerHTML = '';
    return;
  }
  let html = pathSegments(path)
    .map((c) => `<path class="ov-path-closed" d="${openSegmentsPath([cubicSeg(c)])}"/>`)
    .join('');
  const n = path.anchors.length;
  if (drawing && !path.closed && cursor && n > 0) {
    const a = path.anchors[n - 1];
    const band: Seg = { kind: BEZIER, p: a.p, c1: a.hOut ?? a.p, c2: cursor, q: cursor, sweep: 0 };
    html += `<path class="ov-path" d="${openSegmentsPath([band])}"/>`;
  }
  html += anchorsMarkup(path, scale, drawing && !path.closed ? n - 1 : -1, hover.anchor);
  if (hover.mode === 'close' && n > 0) {
    const p0 = path.anchors[0].p;
    html += `<circle class="ov-dot" cx="${f(p0.x)}" cy="${f(p0.y)}" r="${6 / scale}"/>`;
  }
  g.innerHTML = html + snapMarkup(snapPt, scale);
}
