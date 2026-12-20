import type { Face } from '../engine/types';
import { ARTBOARD } from '../grids/grids';
import type { GridType } from '../grids/grids';
import { INK, buildDocArrangement, createLayer, defaultDocument, internStyle, type LogoDocument } from './document';
import { type Shape, cloneShape } from './shapes';

export interface Starter {
  id: string;
  name: string;
  layers: Array<{ type: GridType; density: number }>;
  /** Optional custom shapes (drawn with the shape and pen tools). */
  shapes?: Shape[];
  paint: (f: Face) => string | null;
}

const C = ARTBOARD / 2;
const GRAY = '#A3A3A3';
const ACCENT = '#4F46E5';
const GOLDEN = (1 + Math.sqrt(5)) / 2;

/** Bounding-box centre: a stable location reference for regular cells. */
const centre = (f: Face): { x: number; y: number } => ({ x: f.bbox.x + f.bbox.w / 2, y: f.bbox.y + f.bbox.h / 2 });
const radial = (f: Face): { d: number; dx: number; dy: number } => {
  const c = centre(f);
  const dx = Math.abs(c.x - C);
  const dy = Math.abs(c.y - C);
  return { d: Math.hypot(dx, dy), dx, dy };
};

const HEART = ['..........', '.##....##.', '####..####', '##########', '##########', '.########.', '..######..', '...####...', '....##....', '..........'];

export const STARTERS: Starter[] = [
  {
    id: 'heart',
    name: 'Pixel heart',
    layers: [{ type: 'square', density: 10 }],
    paint: (f) => {
      const c = centre(f);
      const row = Math.floor(c.y / 100);
      const col = Math.floor(c.x / 100);
      return HEART[row]?.[col] === '#' ? INK : null;
    },
  },
  {
    id: 'diamond',
    name: 'Diamond mark',
    layers: [{ type: 'diamonds', density: 8 }],
    paint: (f) => {
      const m = f.bbox.w / 2;
      const { dx, dy } = radial(f);
      const d = dx + dy;
      if (d < 3.5 * m) return INK;
      if (d < 6.25 * m) return ACCENT;
      return null;
    },
  },
  {
    id: 'rosette',
    name: 'Hex rosette',
    layers: [{ type: 'hexagons', density: 5 }],
    paint: (f) => {
      const { d } = radial(f);
      if (d < 110) return INK;
      if (d < 210) return GRAY;
      return null;
    },
  },
  {
    id: 'target',
    name: 'Golden target',
    layers: [{ type: 'golden', density: 6 }],
    paint: (f) => {
      const { d } = radial(f);
      if (d > 450) return GRAY;
      if (d < 45) return INK;
      const ring = Math.floor(Math.log(500 / d) / Math.log(GOLDEN));
      return ring % 2 === 0 ? INK : null;
    },
  },
  {
    id: 'mountain',
    name: 'Mountain',
    layers: [{ type: 'triangles', density: 10 }],
    paint: (f) => {
      const sx = f.seed.x - C;
      const sy = f.seed.y - C;
      if (Math.hypot(f.seed.x - 730, f.seed.y - 300) < 112) return ACCENT;
      return sy > 0.9 * Math.abs(sx) - 180 ? INK : null;
    },
  },
  {
    id: 'mandala',
    name: 'Mandala',
    layers: [{ type: 'flower', density: 4 }],
    paint: (f) => {
      const { d } = radial(f);
      if (d < 240) return INK;
      if (d < 420) return GRAY;
      return null;
    },
  },
  {
    id: 'frame',
    name: 'Brick frame',
    layers: [{ type: 'bricks', density: 10 }],
    paint: (f) => {
      const { dx, dy } = radial(f);
      return dx < 300 && dy < 200 && !(dx < 100 && dy < 100) ? INK : null;
    },
  },
];

/** Materialises a starter into a fully editable document (fills keyed by face key). */
export function buildStarterDocument(s: Starter): LogoDocument {
  const doc = defaultDocument();
  doc.name = s.name;
  doc.layers = s.layers.map((l) => createLayer(l.type, l.density));
  doc.shapes = (s.shapes ?? []).map((shape) => cloneShape(shape));
  const arr = buildDocArrangement(doc);
  for (const f of arr.faces) {
    const color = s.paint(f);
    if (color) {
      doc.fills[f.key] = internStyle(color, null);
      doc.seeds[f.key] = f.seed;
    }
  }
  return doc;
}
