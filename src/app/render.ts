import { sameStyle, type CellStyle } from '../model/document';
import { type CornerSpot, regionCorners, regionFaces, roundedLoop } from '../engine/corners';
import { type Face } from '../engine/types';
import { segmentsPath } from '../engine/region';
import { chainPath, strokesToSegs } from '../export/geometry';
import { shapeStrokes } from '../model/shapes';
import type { EditorStore } from './store';

const NS = 'http://www.w3.org/2000/svg';

/**
 * Renders the arrangement into the SVG canvas. Faces are mounted once per
 * geometry change and then updated in place while painting, so a drag never
 * rebuilds thousands of DOM nodes. Custom shapes are drawn as real strokes
 * above the cells; the selection overlay is drawn by the tools module.
 */
export function createRenderer(svg: SVGSVGElement, store: EditorStore): { regionCorners: (faceId: number) => CornerSpot[] } {
  const facesG = svg.querySelector<SVGGElement>('#faces');
  const gridPath = svg.querySelector<SVGPathElement>('#grid-lines');
  const shapesG = svg.querySelector<SVGGElement>('#shapes');
  const artBg = svg.querySelector<SVGRectElement>('#artboard-bg');
  if (!facesG || !gridPath || !shapesG || !artBg) throw new Error('Canvas structure is missing.');
  const paths: SVGPathElement[] = [];

  /** Two faces belong to one painted region when they carry the same style. */
  const same = (x: number, y: number): boolean => store.styles.has(x) && store.styles.get(x) === store.styles.get(y);
  const radiusOf = (vert: number, face: number): number => store.corners.get(face)?.get(vert) ?? 0;
  const loopsOf = (f: Face): number[][] => [f.loop, ...f.holes.map((g) => store.arr.faces[g].loop)];

  const paint = (id: number): void => {
    const p = paths[id];
    if (!p) return;
    const f = store.arr.faces[id];
    const s = store.styles.get(id);
    // The fill outline follows the rounded corners; the per-cell outline does not.
    if (store.corners.size) p.setAttribute('d', loopsOf(f).map((l) => segmentsPath(roundedLoop(store.arr, l, radiusOf, same))).join(''));
    p.setAttribute('fill', s?.fill ?? 'none');
    if (s?.stroke) {
      p.setAttribute('stroke', s.stroke);
      p.setAttribute('stroke-width', String(s.width));
      p.setAttribute('stroke-linejoin', 'miter');
    } else {
      p.removeAttribute('stroke');
      p.removeAttribute('stroke-width');
    }
    p.dataset.same = s && sameStyle(s, store.current) ? '1' : '0';
  };

  const mountShapes = (): void => {
    const frag = document.createDocumentFragment();
    for (const s of store.doc.shapes) {
      if (!s.visible || s.style.width <= 0) continue;
      const segs = strokesToSegs(shapeStrokes(s));
      if (!segs.length) continue;
      const d = chainPath(segs);
      const closed = segs.length > 1 && segs[0].p.x === segs[segs.length - 1].q.x && segs[0].p.y === segs[segs.length - 1].q.y;
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', closed ? `${d}Z` : d);
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', s.style.color);
      p.setAttribute('stroke-width', String(s.style.width));
      p.dataset.shape = s.id;
      // Shape strokes must not swallow clicks meant for the cells underneath.
      p.setAttribute('pointer-events', 'none');
      frag.appendChild(p);
    }
    shapesG.replaceChildren(frag);
  };

  const mount = (): void => {
    const { arr } = store;
    const frag = document.createDocumentFragment();
    paths.length = 0;
    // Largest first so containers precede any nested faces.
    const sorted = [...arr.faces].sort((a, b) => b.area - a.area);
    for (const f of sorted) {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', f.path);
      p.setAttribute('fill-rule', 'evenodd');
      p.setAttribute('class', 'face');
      p.dataset.id = String(f.id);
      paths[f.id] = p;
      frag.appendChild(p);
    }
    facesG.replaceChildren(frag);
    gridPath.setAttribute('d', arr.gridPath);
    mountShapes();
    for (const f of arr.faces) paint(f.id);
  };

  const syncUi = (): void => {
    let t = store.spaceDown ? 'pan' : store.tool;
    // Alt flips between filling and erasing.
    if (store.altDown) {
      if (t === 'fill') t = 'erase';
      else if (t === 'erase') t = 'fill';
    }
    svg.dataset.tool = t;
    const cur: CellStyle = store.current;
    svg.style.setProperty('--paint', cur.fill ?? '#000000');
    svg.style.setProperty('--paint-stroke', cur.stroke ?? 'transparent');
    svg.style.setProperty('--paint-width', String(cur.width));
    svg.dataset.fillNone = cur.fill ? '0' : '1';
    gridPath.style.display = store.showGrid ? '' : 'none';
    for (const f of store.arr.faces) paint(f.id);
  };

  store.on('geometry', mount);
  store.on('fills', (detail) => {
    for (const id of detail as number[]) paint(id);
  });
  // A rounded corner changes the look of every face sharing the vertex: repaint them all.
  store.on('corners', () => {
    for (const f of store.arr.faces) paint(f.id);
  });
  store.on('ui', syncUi);
  store.on('doc', () => {
    artBg.setAttribute('fill', store.doc.background);
    mountShapes();
  });
  mount();
  syncUi();
  return {
    /** Roundable corners of the painted region that `faceId` belongs to. */
    regionCorners: (faceId: number): CornerSpot[] => regionCorners(store.arr, regionFaces(store.arr, faceId, same), radiusOf, same),
  };
}
