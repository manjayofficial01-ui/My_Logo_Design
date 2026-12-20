import { type CornerSpot } from '../engine/corners';
import { type Pt, dist } from '../engine/math';
import { insideLoop } from '../engine/region';
import type { CellStyle, Tool } from '../model/document';
import { anchorAt, constrainAngle, handleAt, insertAnchor, nearestOnPath, pullHandles, removeAnchor } from '../model/pen';
import {
  type Anchor,
  type PathShape,
  type Shape,
  cloneShape,
  createEllipse,
  createLine,
  createPath,
  createPolygon,
  createRect,
  fitCorners,
  pointInShape,
  polygonVerts,
  rectCorners,
  roundPathCorner,
  shapeCorners,
  scaleShape,
  shapeBBox,
  shapeDistance,
  shapeStrokes,
  translateShape,
} from '../model/shapes';
import { strokesToSegs } from '../export/geometry';
import type { EditorStore } from './store';
import type { Viewport } from './viewport';
import { type PenHover, clearOverlay, showLine, showPen, showPreview, showSelection } from './overlay';

interface Snap {
  p: Pt;
  snapped: boolean;
}

type DrawTool = 'rect' | 'ellipse' | 'polygon';

type Drag =
  | { kind: 'paint'; style: CellStyle | null; seen: Set<number>; lx: number; ly: number }
  | { kind: 'pan'; sx: number; sy: number; cx: number; cy: number }
  | { kind: 'line'; a: Snap; b: Snap }
  | { kind: 'move'; sx: number; sy: number; ox: number; oy: number; px: number; py: number; frame: number }
  | { kind: 'draw'; tool: DrawTool; id: string; a: Pt; frame: number; px: number; py: number; shift: boolean; alt: boolean; snapPt: Pt | null }
  | { kind: 'shapeMove'; id: string; orig: Shape; sx: number; sy: number; px: number; py: number; frame: number }
  | { kind: 'shapeScale'; id: string; orig: Shape; fixed: Pt; start: Pt }
  | { kind: 'anchor'; id: string; index: number; orig: Anchor[]; mode: 'move' | 'pull'; remove: boolean; sx: number; sy: number; moved: boolean }
  | { kind: 'handle'; id: string; index: number; side: 'in' | 'out'; mirror: boolean; otherLen: number; sx: number; sy: number; moved: boolean }
  | { kind: 'newAnchor'; id: string; index: number; sx: number; sy: number }
  /** Direct select: rounding one corner by dragging its widget. */
  | { kind: 'corner'; id: string; index: number; sx: number; sy: number; bis: Pt; start: number; max: number }
  /** Direct select: rounding one corner of a painted region. */
  | { kind: 'cellCorner'; face: number; vert: number; sx: number; sy: number; bis: Pt; start: number; max: number };

const SNAP_PX = 8;
const STEP_PX = 6;
const CLICK_PX = 4;

export interface CanvasApi {
  /** Escape: abandon the gesture in progress (or finish the path being drawn). */
  cancel: () => void;
  /** Enter: commit the path being drawn as an open path. */
  finishPen: () => void;
  /** Backspace while drawing: remove the last anchor. */
  penUndoAnchor: () => void;
  penActive: () => boolean;
  isDrawing: () => boolean;
  refresh: () => void;
}

/** Pointer interaction for the canvas: paint, shapes, pen, selection, grid moving, panning. */
export function bindCanvas(
  svg: SVGSVGElement,
  vp: Viewport,
  store: EditorStore,
  overlay: SVGGElement,
  regionCorners: (faceId: number) => CornerSpot[],
): CanvasApi {
  let drag: Drag | null = null;
  let pinch: { dist: number; cx: number; cy: number } | null = null;
  const pointers = new Map<number, { x: number; y: number }>();
  /** The path currently being drawn with the pen (null when not drawing). */
  let penPathId: string | null = null;
  let penCursor: Pt | null = null;
  let penHover: PenHover = { anchor: -1, mode: '' };
  let penSnap: Pt | null = null;
  /** A painted face whose region's corners are shown (Direct select), or null. */
  let cellSel: number | null = null;

  const cellWidgets = (): string => {
    if (cellSel === null || !store.styles.has(cellSel)) return '';
    const r = 4 / vp.scale;
    return regionCorners(cellSel)
      .map((c) => `<circle class="ov-corner${c.r > 0 ? ' round' : ''}" cx="${Math.round(c.p.x * 100) / 100}" cy="${Math.round(c.p.y * 100) / 100}" r="${r}"/>`)
      .join('');
  };

  const tool = (): Tool => (store.spaceDown ? 'pan' : store.tool);
  const px = (): number => 1 / vp.scale;

  const faceAt = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y);
    const face = el?.closest?.('.face');
    return face ? Number((face as SVGElement).dataset.id) : null;
  };

  /** Nearest grid vertex within a few screen pixels (when snapping is on). */
  const snap = (p: Pt): Snap => {
    if (!store.snap) return { p, snapped: false };
    const reach = SNAP_PX * px();
    let best = -1;
    let bestD = reach;
    const verts = store.arr.verts;
    for (let i = 0; i < verts.length; i++) {
      const v = verts[i];
      if (Math.abs(v.x - p.x) > reach || Math.abs(v.y - p.y) > reach) continue;
      const d = Math.hypot(v.x - p.x, v.y - p.y);
      if (d <= bestD) {
        bestD = d;
        best = i;
      }
    }
    return best >= 0 ? { p: { x: verts[best].x, y: verts[best].y }, snapped: true } : { p, snapped: false };
  };

  const shapeById = (id: string): Shape | undefined => store.doc.shapes.find((s) => s.id === id);
  const selectedPath = (): PathShape | null => {
    const s = store.selectedShape;
    return s && s.kind === 'path' ? s : null;
  };

  // ---- overlay ---------------------------------------------------------------

  const refresh = (): void => {
    if (drag?.kind === 'line') {
      showLine(overlay, drag.a.p, drag.b.p, vp.scale);
      return;
    }
    if (drag?.kind === 'draw') {
      const s = shapeById(drag.id);
      if (s) showPreview(overlay, strokesToSegs(shapeStrokes(s)), vp.scale, drag.snapPt);
      else clearOverlay(overlay);
      return;
    }
    if (drag && (drag.kind === 'anchor' || drag.kind === 'handle' || drag.kind === 'newAnchor')) {
      const s = shapeById(drag.id);
      showPen(overlay, s && s.kind === 'path' ? s : null, null, vp.scale, drag.kind === 'newAnchor', penHover);
      return;
    }
    const t = tool();
    const sel = store.selectedShape;
    if (t === 'select' && sel && sel.visible) {
      showSelection(overlay, sel, vp.scale, 'box');
    } else if (t === 'direct' && sel && sel.visible) {
      showSelection(overlay, sel, vp.scale, sel.kind === 'path' ? 'anchors' : 'corners');
    } else if (t === 'direct') {
      overlay.innerHTML = cellWidgets();
    } else if (t === 'pen' && sel && sel.kind === 'path') {
      showPen(overlay, sel, penCursor, vp.scale, penPathId === sel.id && !sel.closed, penHover, penSnap);
    } else {
      clearOverlay(overlay);
    }
  };

  // ---- painting ----------------------------------------------------------------

  const paint = (id: number): void => {
    const d = drag;
    if (!d || d.kind !== 'paint' || d.seen.has(id)) return;
    d.seen.add(id);
    store.paint(id, d.style);
  };

  // ---- gestures ------------------------------------------------------------------

  const pinchState = () => {
    const [a, b] = [...pointers.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  };

  /** Applies the pending grid move (throttled to animation frames during a drag). */
  const applyMove = (d: Extract<Drag, { kind: 'move' }>): void => {
    const p = vp.toDoc(d.px, d.py);
    store.updateGeometry((doc) => {
      const l = doc.layers.find((x) => x.id === store.activeLayerId);
      if (!l) return;
      l.x = Math.round(d.ox + p.x - d.sx);
      l.y = Math.round(d.oy + p.y - d.sy);
    });
  };

  /** Rectangle/ellipse/polygon parameters from the drag's start and current point. */
  const applyDraw = (d: Extract<Drag, { kind: 'draw' }>): void => {
    const b = snap(vp.toDoc(d.px, d.py));
    d.snapPt = b.snapped ? b.p : null;
    const a = d.a;
    let x0 = a.x;
    let y0 = a.y;
    let x1 = b.p.x;
    let y1 = b.p.y;
    if (d.alt) {
      x0 = a.x - (x1 - a.x);
      y0 = a.y - (y1 - a.y);
    }
    if (d.shift && d.tool !== 'polygon') {
      const w = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      x1 = x0 + Math.sign(x1 - x0 || 1) * w;
      y1 = y0 + Math.sign(y1 - y0 || 1) * w;
    }
    store.updateShape(d.id, (s) => {
      const left = Math.min(x0, x1);
      const top = Math.min(y0, y1);
      const w = Math.abs(x1 - x0);
      const h = Math.abs(y1 - y0);
      if (d.tool === 'rect') {
        if (s.kind !== 'rect') return;
        s.x = left;
        s.y = top;
        s.w = w;
        s.h = h;
        s.name = Math.abs(w - h) < 1e-6 ? 'Square' : 'Rectangle';
      } else if (d.tool === 'ellipse') {
        if (s.kind !== 'ellipse') return;
        s.cx = left + w / 2;
        s.cy = top + h / 2;
        s.rx = w / 2;
        s.ry = h / 2;
        s.name = Math.abs(s.rx - s.ry) < 1e-6 ? 'Circle' : 'Ellipse';
      } else if (s.kind === 'polygon') {
        let ang = (Math.atan2(y1 - a.y, x1 - a.x) * 180) / Math.PI;
        if (d.shift) ang = Math.round(ang / 45) * 45;
        s.cx = a.x;
        s.cy = a.y;
        s.r = Math.hypot(x1 - a.x, y1 - a.y);
        s.rotation = ang;
      }
    }, true);
  };

  const degenerate = (s: Shape): boolean => {
    if (s.kind === 'rect') return s.w < 1 || s.h < 1;
    if (s.kind === 'ellipse') return s.rx < 1 || s.ry < 1;
    if (s.kind === 'polygon') return s.r < 1;
    return false;
  };

  const beginDraw = (t: DrawTool, e: PointerEvent): void => {
    const a = snap(vp.toDoc(e.clientX, e.clientY));
    const shape: Shape =
      t === 'rect' ? createRect(a.p.x, a.p.y, 0, 0) : t === 'ellipse' ? createEllipse(a.p.x, a.p.y, 0, 0) : createPolygon(a.p.x, a.p.y, 0, store.polygonSides, -90);
    store.begin();
    store.updateGeometry((doc) => {
      doc.shapes.push(shape);
    });
    store.selectShape(shape.id);
    drag = { kind: 'draw', tool: t, id: shape.id, a: a.p, frame: 0, px: e.clientX, py: e.clientY, shift: e.shiftKey, alt: e.altKey, snapPt: null };
  };

  const replaceShape = (id: string, next: Shape, gesture: boolean): void => {
    store.updateShape(id, (s) => Object.assign(s, next), gesture);
  };

  /** Sets one corner's radius (rect/polygon) or rounds a path anchor. */
  const setCorner = (id: string, index: number, radius: number, gesture: boolean): void => {
    store.updateShape(
      id,
      (s) => {
        if (s.kind === 'rect' || s.kind === 'polygon') {
          s.corners = fitCorners(s.corners, s.corners.length);
          if (s.corners[index] !== undefined) s.corners[index] = Math.max(0, radius);
        } else if (s.kind === 'path') roundPathCorner(s, index, radius);
      },
      gesture,
    );
  };

  /** Unit vector from a corner into the shape, halfway between its two edges: the direction a radius grows. */
  const inwardDirection = (shape: Shape, index: number): Pt => {
    const v = shape.kind === 'rect' ? rectCorners(shape) : shape.kind === 'polygon' ? polygonVerts(shape) : shape.kind === 'path' ? shape.anchors.map((a) => a.p) : [];
    const n = v.length;
    const c = v[index];
    if (n < 3 || !c) return { x: -1, y: -1 };
    const unit = (a: Pt, b: Pt): Pt => {
      const l = dist(a, b) || 1;
      return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    };
    const a = unit(c, v[(index + n - 1) % n]);
    const b = unit(c, v[(index + 1) % n]);
    const l = Math.hypot(a.x + b.x, a.y + b.y);
    // A perfectly folded corner has no bisector: use the normal of one edge.
    return l < 1e-6 ? { x: -b.y, y: b.x } : { x: (a.x + b.x) / l, y: (a.y + b.y) / l };
  };

  const applyCorner = (d: Extract<Drag, { kind: 'corner' }>, e: PointerEvent): void => {
    const p = vp.toDoc(e.clientX, e.clientY);
    const dx = p.x - d.sx;
    const dy = p.y - d.sy;
    const along = dx * d.bis.x + dy * d.bis.y;
    const across = Math.abs(dx * -d.bis.y + dy * d.bis.x);
    // Sliding along an edge away from the corner also means "more curve", so any outward drag lowers the radius.
    const grow = across > Math.abs(along) && along < 0 ? across : along;
    setCorner(d.id, d.index, Math.min(d.max, d.start + grow), true);
  };

  /** Unit bisector at a face corner, pointing into the face. */
  const cellInward = (face: number, vert: number): Pt => {
    const a = store.arr;
    const loop = a.faces[face].loop;
    const i = Math.max(0, loop.findIndex((h) => a.heTo[h] === vert));
    const c = a.verts[vert];
    const unit = (q: Pt): Pt => {
      const l = dist(c, q) || 1;
      return { x: (q.x - c.x) / l, y: (q.y - c.y) / l };
    };
    const u = unit(a.verts[a.heFrom[loop[i]]]);
    const v = unit(a.verts[a.heTo[loop[(i + 1) % loop.length]]]);
    const l = Math.hypot(u.x + v.x, u.y + v.y) || 1;
    const bis = { x: (u.x + v.x) / l, y: (u.y + v.y) / l };
    const probe = (b: Pt): boolean => insideLoop(a, loop, { x: c.x + b.x, y: c.y + b.y });
    return probe(bis) ? bis : { x: -bis.x, y: -bis.y };
  };

  const applyCellCorner = (d: Extract<Drag, { kind: 'cellCorner' }>, e: PointerEvent): void => {
    const p = vp.toDoc(e.clientX, e.clientY);
    const dx = p.x - d.sx;
    const dy = p.y - d.sy;
    const along = dx * d.bis.x + dy * d.bis.y;
    const across = Math.abs(dx * -d.bis.y + dy * d.bis.x);
    store.setCornerRadius(d.face, d.vert, Math.min(d.max, d.start + (across > Math.abs(along) && along < 0 ? across : along)));
  };

  /** Snaps a translated shape's top-left corner to a grid vertex and returns the adjusted delta. */
  const snappedDelta = (orig: Shape, dx: number, dy: number): { dx: number; dy: number } => {
    if (!store.snap) return { dx, dy };
    const b = shapeBBox(orig);
    const s = snap({ x: b.x + dx, y: b.y + dy });
    return s.snapped ? { dx: s.p.x - b.x, dy: s.p.y - b.y } : { dx, dy };
  };

  const applyShapeMove = (d: Extract<Drag, { kind: 'shapeMove' }>): void => {
    const p = vp.toDoc(d.px, d.py);
    const { dx, dy } = snappedDelta(d.orig, p.x - d.sx, p.y - d.sy);
    const next = cloneShape(d.orig);
    translateShape(next, dx, dy);
    replaceShape(d.id, next, true);
  };

  const applyShapeScale = (d: Extract<Drag, { kind: 'shapeScale' }>, e: PointerEvent): void => {
    const p = vp.toDoc(e.clientX, e.clientY);
    const k = Math.max(0.02, dist(p, d.fixed) / Math.max(1e-6, dist(d.start, d.fixed)));
    const next = cloneShape(d.orig);
    scaleShape(next, k, d.fixed);
    replaceShape(d.id, next, true);
  };

  // ---- pen tool -------------------------------------------------------------------

  const penTol = (): number => (SNAP_PX - 2) * px();

  const setPath = (id: string, mutate: (p: PathShape) => void, gesture: boolean): void => {
    store.updateShape(
      id,
      (s) => {
        if (s.kind === 'path') mutate(s);
      },
      gesture,
    );
  };

  /** Click on the canvas with the pen: everything is resolved by what is under the pointer. */
  const penDown = (e: PointerEvent): void => {
    const raw = vp.toDoc(e.clientX, e.clientY);
    const hitP = raw;
    const s = snap(raw);
    penSnap = null;
    const path = selectedPath();
    const drawing = !!path && penPathId === path.id && !path.closed;

    // 1. A handle knob of the selected path.
    if (path) {
      const h = handleAt(path, hitP, penTol());
      if (h) {
        store.begin();
        const a = path.anchors[h.anchor];
        const opposite = h.side === 'in' ? a.hOut : a.hIn;
        drag = { kind: 'handle', id: path.id, index: h.anchor, side: h.side, mirror: isSmoothAnchor(a) && !e.altKey, otherLen: opposite ? dist(opposite, a.p) : 0, sx: hitP.x, sy: hitP.y, moved: false };
        return;
      }
      // 2. An anchor of the selected path.
      const ai = anchorAt(path, hitP, penTol());
      if (ai >= 0) {
        const n = path.anchors.length;
        if (drawing && ai === 0 && n > 1) {
          setPath(path.id, (p) => {
            p.closed = true;
          }, false);
          penPathId = null;
          return;
        }
        // Clicking the last anchor ends the path; with Alt it is edited like any other anchor.
        if (drawing && ai === n - 1 && n > 1 && !e.altKey) {
          penPathId = null;
          refresh();
          return;
        }
        // Alt on an anchor removes it (on click) or pulls out handles (on drag).
        const a = path.anchors[ai];
        store.begin();
        drag = { kind: 'anchor', id: path.id, index: ai, orig: path.anchors.map(cloneAnchor), mode: e.altKey && !a.hIn && !a.hOut ? 'pull' : 'move', remove: e.altKey, sx: hitP.x, sy: hitP.y, moved: false };
        return;
      }
      // 3. Shift+click on a segment adds an anchor.
      if (e.shiftKey) {
        const hit = nearestOnPath(path, hitP);
        if (hit && hit.dist <= penTol()) {
          setPath(path.id, (p) => insertAnchor(p, hit.seg, hit.t), false);
          return;
        }
      }
    }

    // 4. Empty space: add an anchor, starting a new path when needed.
    let target = path;
    let index: number;
    if (!target || !drawing || target.closed) {
      const anchor: Anchor = { p: s.p, hIn: null, hOut: null };
      const created = createPath([anchor]);
      store.begin();
      store.updateGeometry((doc) => {
        doc.shapes.push(created);
      });
      store.selectShape(created.id);
      penPathId = created.id;
      target = created;
      index = 0;
    } else {
      index = target.anchors.length;
      store.begin();
      setPath(target.id, (p) => {
        p.anchors.push({ p: s.p, hIn: null, hOut: null });
      }, true);
    }
    penSnap = s.snapped ? s.p : null;
    drag = { kind: 'newAnchor', id: target.id, index, sx: s.p.x, sy: s.p.y };
  };

  const cloneAnchor = (a: Anchor): Anchor => ({ p: { ...a.p }, hIn: a.hIn ? { ...a.hIn } : null, hOut: a.hOut ? { ...a.hOut } : null });
  const isSmoothAnchor = (a: Anchor): boolean => {
    if (!a.hIn || !a.hOut) return false;
    const ux = a.hOut.x - a.p.x;
    const uy = a.hOut.y - a.p.y;
    const vx = a.hIn.x - a.p.x;
    const vy = a.hIn.y - a.p.y;
    const lu = Math.hypot(ux, uy);
    const lv = Math.hypot(vx, vy);
    return lu > 1e-9 && lv > 1e-9 && (ux * vx + uy * vy) / (lu * lv) < -0.9999;
  };

  /** Live update of an anchor/handle drag. */
  const applyPenDrag = (d: Drag, e: PointerEvent): void => {
    if (d.kind === 'newAnchor') {
      const p = vp.toDoc(e.clientX, e.clientY);
      const moved = Math.hypot(p.x - d.sx, p.y - d.sy) * vp.scale > CLICK_PX;
      setPath(d.id, (path) => {
        const a = path.anchors[d.index];
        if (!a) return;
        if (!moved) {
          a.hOut = null;
          a.hIn = null;
          return;
        }
        let v = e.shiftKey ? constrainAngle(p.x - a.p.x, p.y - a.p.y) : { x: p.x - a.p.x, y: p.y - a.p.y };
        if (Math.hypot(v.x, v.y) < 1e-9) v = { x: 0, y: 0 };
        a.hOut = v.x || v.y ? { x: a.p.x + v.x, y: a.p.y + v.y } : null;
        // Alt breaks the pairing: a corner point with a single handle.
        a.hIn = e.altKey || !a.hOut ? null : { x: a.p.x - v.x, y: a.p.y - v.y };
      }, true);
      return;
    }
    if (d.kind === 'anchor') {
      const p = vp.toDoc(e.clientX, e.clientY);
      const moved = Math.hypot(p.x - d.sx, p.y - d.sy) * vp.scale > CLICK_PX;
      if (!moved) return;
      d.moved = true;
      const orig = d.orig[d.index];
      if (!orig) return;
      if (d.mode === 'pull') {
        let v = e.shiftKey ? constrainAngle(p.x - orig.p.x, p.y - orig.p.y) : { x: p.x - orig.p.x, y: p.y - orig.p.y };
        if (Math.hypot(v.x, v.y) < 1e-9) v = { x: 0, y: 0 };
        setPath(d.id, (path) => {
          const a = path.anchors[d.index];
          if (!a) return;
          pullHandles(a, v.x, v.y);
        }, true);
        return;
      }
      const target = snap({ x: orig.p.x + (p.x - d.sx), y: orig.p.y + (p.y - d.sy) });
      const dx = target.p.x - orig.p.x;
      const dy = target.p.y - orig.p.y;
      penSnap = target.snapped ? target.p : null;
      // Only this anchor moves, handles included.
      setPath(d.id, (path) => {
        const a = path.anchors[d.index];
        const o = d.orig[d.index];
        if (!a || !o) return;
        a.p = { x: o.p.x + dx, y: o.p.y + dy };
        a.hIn = o.hIn ? { x: o.hIn.x + dx, y: o.hIn.y + dy } : null;
        a.hOut = o.hOut ? { x: o.hOut.x + dx, y: o.hOut.y + dy } : null;
      }, true);
      return;
    }
    if (d.kind === 'handle') {
      const p = vp.toDoc(e.clientX, e.clientY);
      const moved = Math.hypot(p.x - d.sx, p.y - d.sy) * vp.scale > CLICK_PX;
      if (!moved) return;
      d.moved = true;
      setPath(d.id, (path) => {
        const a = path.anchors[d.index];
        if (!a) return;
        const v = e.shiftKey ? constrainAngle(p.x - a.p.x, p.y - a.p.y) : { x: p.x - a.p.x, y: p.y - a.p.y };
        const len = Math.hypot(v.x, v.y);
        const handle = len > 1e-9 ? { x: a.p.x + v.x, y: a.p.y + v.y } : null;
        const other = d.side === 'in' ? 'hOut' : 'hIn';
        if (d.side === 'in') a.hIn = handle;
        else a.hOut = handle;
        // Keep the point smooth: the opposite handle mirrors the direction (Alt breaks the pairing).
        if (d.mirror && !e.altKey) {
          const l = d.otherLen || len;
          a[other] = handle ? { x: a.p.x - (v.x / len) * l, y: a.p.y - (v.y / len) * l } : null;
        }
      }, true);
    }
  };

  /** Rubber band and cursor feedback while hovering with the pen. */
  const penMoveHover = (e: PointerEvent): void => {
    const path = selectedPath();
    const raw = vp.toDoc(e.clientX, e.clientY);
    penCursor = raw;
    penSnap = null;
    penHover = { anchor: -1, mode: '' };
    if (!path) return;
    const drawing = penPathId === path.id && !path.closed;
    if (drawing) {
      const s = snap(raw);
      if (s.snapped) {
        penCursor = s.p;
        penSnap = s.p;
      }
      const ai = anchorAt(path, raw, penTol());
      if (ai === 0 && path.anchors.length > 1) penHover = { anchor: 0, mode: 'close' };
      else if (ai >= 0 && ai === path.anchors.length - 1) penHover = { anchor: ai, mode: '' };
    }
    if (e.altKey) {
      const ai = anchorAt(path, raw, penTol());
      if (ai >= 0 && path.anchors.length > (path.closed ? 3 : 2)) penHover = { anchor: ai, mode: 'remove' };
    } else if (e.shiftKey) {
      const hit = nearestOnPath(path, raw);
      if (hit && hit.dist <= penTol()) penHover = { anchor: -1, mode: 'add' };
    }
    svg.dataset.pen = penHover.mode;
  };

  const finishPen = (): void => {
    if (drag && (drag.kind === 'newAnchor' || drag.kind === 'anchor' || drag.kind === 'handle')) return;
    const id = penPathId;
    penPathId = null;
    const s = id ? shapeById(id) : undefined;
    if (s && s.kind === 'path' && s.anchors.length < 2 && !s.closed) store.removeShape(id!);
    refresh();
  };

  // ---- pointer events ----------------------------------------------------------------

  svg.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      if (drag && drag.kind !== 'pan' && drag.kind !== 'line') store.cancelTransaction();
      drag = null;
      clearOverlay(overlay);
      pinch = pinchState();
      return;
    }
    if (e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    try {
      svg.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already-released pointers cannot be captured */
    }
    const t = e.button === 1 ? 'pan' : tool();
    const p = vp.toDoc(e.clientX, e.clientY);
    penSnap = null;
    if (t === 'fill' || t === 'erase') {
      const id = faceAt(e.clientX, e.clientY);
      if (id === null) return;
      const existing = store.styles.get(id);
      const erase = t === 'erase' || store.altDown || sameCell(existing, store.current);
      store.begin();
      drag = { kind: 'paint', style: erase ? null : store.current, seen: new Set(), lx: e.clientX, ly: e.clientY };
      paint(id);
    } else if (t === 'pan') {
      drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, cx: vp.x, cy: vp.y };
      svg.classList.add('grabbing');
    } else if (t === 'line') {
      const s = snap(p);
      drag = { kind: 'line', a: s, b: s };
      showLine(overlay, s.p, s.p, vp.scale);
    } else if (t === 'rect' || t === 'ellipse' || t === 'polygon') {
      beginDraw(t, e);
    } else if (t === 'move') {
      if (!store.activeLayer) return;
      store.begin();
      drag = { kind: 'move', sx: p.x, sy: p.y, ox: store.activeLayer.x, oy: store.activeLayer.y, px: p.x, py: p.y, frame: 0 };
    } else if (t === 'direct') {
      const sel = store.selectedShape;
      if (sel && sel.visible) {
        const found = shapeCorners(sel);
        const ci = found.findIndex((c) => c.max > 0 && dist(c.p, p) <= 10 * px());
        if (ci >= 0) {
          // Alt+click sharpens the corner again; dragging its widget curves it.
          if (e.altKey) {
            setCorner(sel.id, ci, 0, false);
            return;
          }
          store.begin();
          drag = { kind: 'corner', id: sel.id, index: ci, sx: p.x, sy: p.y, bis: inwardDirection(sel, ci), start: found[ci].r, max: found[ci].max };
          return;
        }
        if (sel.kind === 'path' && (anchorAt(sel, p, penTol()) >= 0 || handleAt(sel, p, penTol()))) {
          penDown(e);
          return;
        }
      }
      const hit = shapeAt(p, 8 * px());
      if (!hit) {
        // Not a shape: a painted region offers its corners instead.
        const face = faceAt(e.clientX, e.clientY);
        cellSel = null;
        store.selectShape(null);
        if (face === null || !store.styles.has(face)) return;
        cellSel = face;
        const found = regionCorners(face).find((c) => dist(c.p, p) <= 10 * px());
        if (!found) {
          refresh();
          return;
        }
        if (e.altKey) {
          store.setCornerRadius(found.face, found.vert, 0);
          refresh();
          return;
        }
        store.begin();
        drag = { kind: 'cellCorner', face: found.face, vert: found.vert, sx: p.x, sy: p.y, bis: cellInward(found.face, found.vert), start: found.r, max: found.max };
        return;
      }
      cellSel = null;
      store.selectShape(hit.id);
      store.begin();
      drag = { kind: 'shapeMove', id: hit.id, orig: cloneShape(hit), sx: p.x, sy: p.y, px: p.x, py: p.y, frame: 0 };
    } else if (t === 'select') {
      const sel = store.selectedShape;
      if (sel && sel.visible) {
        const b = shapeBBox(sel);
        const tol = 8 * px();
        const corners = [
          { x: b.x, y: b.y },
          { x: b.x + b.w, y: b.y },
          { x: b.x + b.w, y: b.y + b.h },
          { x: b.x, y: b.y + b.h },
        ];
        const ci = corners.findIndex((c) => dist(c, p) <= tol);
        if (ci >= 0 && (b.w > 1e-6 || b.h > 1e-6)) {
          const fixed = corners[(ci + 2) % 4];
          store.begin();
          drag = { kind: 'shapeScale', id: sel.id, orig: cloneShape(sel), fixed, start: corners[ci] };
          return;
        }
      }
      const hit = shapeAt(p, 8 * px());
      if (!hit) {
        store.selectShape(null);
        return;
      }
      store.selectShape(hit.id);
      store.begin();
      drag = { kind: 'shapeMove', id: hit.id, orig: cloneShape(hit), sx: p.x, sy: p.y, px: p.x, py: p.y, frame: 0 };
    } else if (t === 'pen') {
      penDown(e);
    }
  });

  const shapeAt = (p: Pt, tol: number): Shape | null => {
    for (let i = store.doc.shapes.length - 1; i >= 0; i--) {
      const s = store.doc.shapes[i];
      if (s.visible && shapeDistance(s, p) <= tol) return s;
    }
    return null;
  };

  svg.addEventListener('pointermove', (e) => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch) {
      if (pointers.size >= 2 && pinch.dist > 0) {
        const s = pinchState();
        if (s.dist > 0) vp.zoomAt(pinch.cx, pinch.cy, s.dist / pinch.dist);
        vp.panByPx(s.cx - pinch.cx, s.cy - pinch.cy);
        pinch = s;
      }
      return;
    }
    const d = drag;
    if (!d) {
      if (tool() === 'pen') {
        penMoveHover(e);
        refresh();
      }
      return;
    }
    if (d.kind === 'paint') {
      const steps = Math.max(1, Math.ceil(Math.hypot(e.clientX - d.lx, e.clientY - d.ly) / STEP_PX));
      for (let i = 1; i <= steps; i++) {
        const id = faceAt(d.lx + ((e.clientX - d.lx) * i) / steps, d.ly + ((e.clientY - d.ly) * i) / steps);
        if (id !== null) paint(id);
      }
      d.lx = e.clientX;
      d.ly = e.clientY;
    } else if (d.kind === 'pan') {
      vp.set(d.cx - (e.clientX - d.sx) / vp.scale, d.cy - (e.clientY - d.sy) / vp.scale);
    } else if (d.kind === 'line') {
      let b = snap(vp.toDoc(e.clientX, e.clientY));
      if (e.shiftKey && !b.snapped) {
        const dx = b.p.x - d.a.p.x;
        const dy = b.p.y - d.a.p.y;
        const v = constrainAngle(dx, dy);
        b = { p: { x: d.a.p.x + v.x, y: d.a.p.y + v.y }, snapped: false };
      }
      d.b = b;
      showLine(overlay, d.a.p, d.b.p, vp.scale);
    } else if (d.kind === 'move') {
      d.px = e.clientX;
      d.py = e.clientY;
      if (!d.frame) {
        d.frame = requestAnimationFrame(() => {
          d.frame = 0;
          applyMove(d);
        });
      }
    } else if (d.kind === 'draw') {
      d.px = e.clientX;
      d.py = e.clientY;
      d.shift = e.shiftKey;
      d.alt = e.altKey;
      if (!d.frame) {
        d.frame = requestAnimationFrame(() => {
          d.frame = 0;
          applyDraw(d);
          refresh();
        });
      }
    } else if (d.kind === 'shapeMove') {
      d.px = e.clientX;
      d.py = e.clientY;
      if (!d.frame) {
        d.frame = requestAnimationFrame(() => {
          d.frame = 0;
          applyShapeMove(d);
        });
      }
    } else if (d.kind === 'shapeScale') {
      applyShapeScale(d, e);
    } else if (d.kind === 'corner') {
      applyCorner(d, e);
    } else if (d.kind === 'cellCorner') {
      applyCellCorner(d, e);
    } else {
      applyPenDrag(d, e);
    }
  });

  const up = (e: PointerEvent): void => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    const d = drag;
    if (!d) return;
    drag = null;
    try {
      svg.releasePointerCapture(e.pointerId);
    } catch {
      /* pointer was not captured */
    }
    if (d.kind === 'paint') {
      store.endTransaction();
    } else if (d.kind === 'move') {
      if (d.frame) {
        cancelAnimationFrame(d.frame);
        applyMove(d);
      }
      store.endTransaction();
    } else if (d.kind === 'pan') {
      svg.classList.remove('grabbing');
    } else if (d.kind === 'line') {
      clearOverlay(overlay);
      // A click or a jitter of a few pixels is not a line.
      if (dist(d.a.p, d.b.p) * vp.scale > CLICK_PX) store.addShape(createLine(d.a.p, d.b.p));
    } else if (d.kind === 'draw') {
      if (d.frame) {
        cancelAnimationFrame(d.frame);
        applyDraw(d);
      }
      const s = shapeById(d.id);
      if (!s || degenerate(s)) store.cancelTransaction();
      else store.endTransaction();
    } else if (d.kind === 'shapeMove') {
      if (d.frame) {
        cancelAnimationFrame(d.frame);
        applyShapeMove(d);
      }
      store.endTransaction();
    } else if (d.kind === 'shapeScale' || d.kind === 'corner' || d.kind === 'cellCorner') {
      store.endTransaction();
    } else if (d.kind === 'newAnchor') {
      store.endTransaction();
      penSnap = null;
    } else if (d.kind === 'anchor') {
      if (!d.moved) {
        store.cancelTransaction();
        const path = shapeById(d.id);
        if (path && path.kind === 'path') {
          const a = path.anchors[d.index];
          const n = path.anchors.length;
          if (d.remove) {
            // Alt+click: remove the point. A closed shape keeps at least three, an open path two.
            if (n > (path.closed ? 3 : 2)) setPath(d.id, (p) => removeAnchor(p, d.index), false);
            else if (!path.closed) {
              // Too few points left for a path: drop it.
              store.removeShape(d.id);
              penPathId = null;
            }
          } else if (a && (a.hIn || a.hOut)) {
            // Click a smooth anchor: convert it to a corner.
            setPath(d.id, (p) => {
              p.anchors[d.index] = { p: p.anchors[d.index].p, hIn: null, hOut: null };
            }, false);
          } else {
            // Click an end anchor of an open path: continue drawing from there.
            if (!path.closed && n > 1 && (d.index === 0 || d.index === n - 1)) {
              if (d.index === 0) {
                setPath(d.id, (p) => {
                  p.anchors.reverse();
                  p.anchors.forEach((an) => {
                    const t = an.hIn;
                    an.hIn = an.hOut;
                    an.hOut = t;
                  });
                }, false);
              }
              penPathId = d.id;
            }
          }
        }
      } else store.endTransaction();
      penSnap = null;
    } else if (d.kind === 'handle') {
      if (!d.moved) {
        store.cancelTransaction();
        if (e.altKey) {
          // Alt-click a handle retracts it.
          setPath(d.id, (p) => {
            const a = p.anchors[d.index];
            if (a) {
              if (d.side === 'in') a.hIn = null;
              else a.hOut = null;
            }
          }, false);
        }
      } else store.endTransaction();
    }
    refresh();
  };

  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);

  svg.addEventListener('pointerleave', () => {
    penCursor = null;
    if (!drag) refresh();
  });

  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025));
    vp.zoomAt(e.clientX, e.clientY, factor);
  }, { passive: false });

  svg.addEventListener('contextmenu', (e) => e.preventDefault());

  vp.onChange(() => {
    if (!drag || drag.kind === 'line') refresh();
  });

  const onGeometry = (): void => {
    if (cellSel !== null && !store.styles.has(cellSel)) cellSel = null;
    // A drag that owns the overlay re-renders itself; selection outlines follow the geometry.
    if (drag && (drag.kind === 'draw' || drag.kind === 'line')) return;
    refresh();
  };
  store.on('geometry', onGeometry);
  store.on('ui', () => {
    if (tool() !== 'pen') {
      if (penPathId) finishPen();
      penCursor = null;
    }
    refresh();
  });

  return {
    cancel: () => {
      const d = drag;
      drag = null;
      if (d) {
        clearOverlay(overlay);
        svg.classList.remove('grabbing');
        if (d.kind === 'paint' || d.kind === 'move' || d.kind === 'draw' || d.kind === 'shapeMove' || d.kind === 'shapeScale' || d.kind === 'corner' || d.kind === 'cellCorner' || d.kind === 'anchor' || d.kind === 'handle' || d.kind === 'newAnchor') store.cancelTransaction();
        if ('frame' in d && d.frame) cancelAnimationFrame(d.frame);
        refresh();
        return;
      }
      if (penPathId) finishPen();
      else store.selectShape(null);
    },
    finishPen,
    penUndoAnchor: () => {
      const id = penPathId;
      const s = id ? shapeById(id) : undefined;
      if (!s || s.kind !== 'path') return;
      if (s.anchors.length > 1) setPath(id!, (p) => void p.anchors.pop(), false);
      else {
        store.removeShape(id!);
        penPathId = null;
      }
      refresh();
    },
    penActive: () => penPathId !== null,
    isDrawing: () => drag !== null,
    refresh,
  };
}

const sameCell = (a: CellStyle | undefined, b: CellStyle): boolean => a === b || (!!a && a.fill === b.fill && a.stroke === b.stroke && a.width === b.width);

/** Fills every cell whose seed lies inside a closed shape (one undo entry). */
export function fillInsideShape(store: EditorStore, shapeId: string, style: CellStyle): number {
  const s = store.doc.shapes.find((x) => x.id === shapeId);
  if (!s) return 0;
  let n = 0;
  store.begin();
  for (const f of store.arr.faces) {
    if (pointInShape(s, f.seed) && !store.styles.has(f.id)) {
      store.paint(f.id, style);
      n++;
    }
  }
  store.endTransaction();
  return n;
}
