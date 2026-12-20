import { type Pt, type Rect, add, mul, rotateAround } from '../engine/math';
import { type Stroke, circleStrokes, clipLine, lineXY, transformStroke } from '../engine/stroke';

export type GridType =
  | 'square'
  | 'diagonals'
  | 'triangles'
  | 'hexagons'
  | 'diamonds'
  | 'bricks'
  | 'circle-square'
  | 'golden'
  | 'flower'
  | 'iso';

export interface GridDef {
  type: GridType;
  name: string;
  min: number;
  max: number;
  def: number;
  densityLabel: string;
  icon: string;
  generate: (density: number) => Stroke[];
}

export const ARTBOARD = 1000;
export const CENTER: Pt = { x: ARTBOARD / 2, y: ARTBOARD / 2 };

/** Strokes are generated well past the artboard so rotated layers still cover it. */
const MARGIN = ARTBOARD;
const BOX: Rect = { x: -MARGIN, y: -MARGIN, w: ARTBOARD + 2 * MARGIN, h: ARTBOARD + 2 * MARGIN };
const SQ3 = Math.sqrt(3);
const GOLDEN = (1 + Math.sqrt(5)) / 2;

const edge = (a: Pt, b: Pt): Stroke => lineXY(a.x, a.y, b.x, b.y);

/** A family of parallel lines through the artboard centre with a given perpendicular spacing. */
function family(normal: Pt, dir: Pt, spacing: number): Stroke[] {
  const out: Stroke[] = [];
  const reach = (ARTBOARD / 2 + MARGIN) * Math.SQRT2 + 1;
  const K = Math.ceil(reach / spacing);
  for (let k = -K; k <= K; k++) {
    const s = clipLine(add(CENTER, mul(normal, k * spacing)), dir, BOX);
    if (s) out.push(s);
  }
  return out;
}

function square(d: number): Stroke[] {
  const s = ARTBOARD / d;
  const out: Stroke[] = [];
  for (let i = 0; i <= d; i++) {
    out.push(lineXY(i * s, 0, i * s, ARTBOARD), lineXY(0, i * s, ARTBOARD, i * s));
  }
  return out;
}

function diagonals(d: number): Stroke[] {
  const out = square(d);
  const s = ARTBOARD / d;
  for (let i = 0; i < d; i++) {
    for (let j = 0; j < d; j++) {
      const x = i * s;
      const y = j * s;
      out.push(lineXY(x, y, x + s, y + s), lineXY(x + s, y, x, y + s));
    }
  }
  return out;
}

/** Equilateral triangles, `d` across. */
function triangles(d: number): Stroke[] {
  const h = (ARTBOARD / d) * (SQ3 / 2);
  return [
    ...family({ x: 0, y: 1 }, { x: 1, y: 0 }, h),
    ...family({ x: -SQ3 / 2, y: 0.5 }, { x: 0.5, y: SQ3 / 2 }, h),
    ...family({ x: SQ3 / 2, y: 0.5 }, { x: 0.5, y: -SQ3 / 2 }, h),
  ];
}

function hexRadius(d: number): number {
  return ARTBOARD / (d * SQ3);
}

function hexCenters(d: number): Pt[] {
  const R = hexRadius(d);
  const w = (SQ3 * R) / 2;
  const I = Math.ceil((ARTBOARD / 2 + MARGIN) / w) + 1;
  const J = Math.ceil((ARTBOARD / 2 + MARGIN) / (3 * R)) + 1;
  const out: Pt[] = [];
  for (let i = -I; i <= I; i++) {
    for (let j = -J; j <= J; j++) {
      out.push({ x: CENTER.x + i * w, y: CENTER.y + j * 3 * R + (Math.abs(i) % 2) * 1.5 * R });
    }
  }
  return out;
}

/** Pointy-topped hexagon vertices, starting at the top. */
function hexVerts(c: Pt, R: number): Pt[] {
  return Array.from({ length: 6 }, (_, k) => {
    const ang = (k * Math.PI) / 3;
    return { x: c.x + R * Math.sin(ang), y: c.y - R * Math.cos(ang) };
  });
}

function hexagons(d: number): Stroke[] {
  const R = hexRadius(d);
  const out: Stroke[] = [];
  for (const c of hexCenters(d)) {
    const v = hexVerts(c, R);
    // NE, SE and W edges are unique to each hexagon; the others belong to neighbours.
    out.push(edge(v[0], v[1]), edge(v[2], v[3]), edge(v[4], v[5]));
  }
  return out;
}

/** Honeycomb with the three long diagonals of every hexagon (isometric cubes). */
function iso(d: number): Stroke[] {
  const R = hexRadius(d);
  const out: Stroke[] = [];
  for (const c of hexCenters(d)) {
    const v = hexVerts(c, R);
    out.push(edge(v[0], v[1]), edge(v[2], v[3]), edge(v[4], v[5]));
    for (const k of [0, 1, 2]) out.push(edge(v[k], v[k + 3]));
  }
  return out;
}

/** Squares rotated 45°; `d` diamonds across the centre row. */
function diamonds(d: number): Stroke[] {
  const p = ARTBOARD / (2 * d);
  const s = 1 / Math.SQRT2;
  return [...family({ x: s, y: -s }, { x: s, y: s }, p), ...family({ x: s, y: s }, { x: s, y: -s }, p)];
}

/** Running-bond bricks, `d` rows tall. */
function bricks(d: number): Stroke[] {
  const h = ARTBOARD / d;
  const out: Stroke[] = [];
  for (let r = 0; r <= d; r++) out.push(lineXY(0, r * h, ARTBOARD, r * h));
  for (let r = 0; r < d; r++) {
    for (let x = (r % 2) * h; x <= ARTBOARD + 1e-9; x += 2 * h) {
      if (x > 1e-9 && x < ARTBOARD - 1e-9) out.push(lineXY(x, r * h, x, (r + 1) * h));
    }
  }
  return out;
}

function circleSquare(d: number): Stroke[] {
  const out = square(d);
  const s = ARTBOARD / d;
  for (let i = 0; i < d; i++) {
    for (let j = 0; j < d; j++) out.push(...circleStrokes({ x: i * s + s / 2, y: j * s + s / 2 }, s / 2));
  }
  return out;
}

/** Concentric circles whose radii shrink by the golden ratio, split into sectors. */
function golden(levels: number): Stroke[] {
  const out: Stroke[] = [];
  for (let k = 0; k < levels; k++) out.push(...circleStrokes(CENTER, ARTBOARD / 2 / Math.pow(GOLDEN, k)));
  for (const dir of [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: -1 }]) {
    const s = clipLine(CENTER, dir, BOX);
    if (s) out.push(s);
  }
  return out;
}

/** Overlapping circles on a triangular lattice with radius equal to the spacing. */
function flower(d: number): Stroke[] {
  const s = ARTBOARD / d;
  const out: Stroke[] = [];
  const I = Math.ceil((ARTBOARD / 2 + MARGIN) / s) + 1;
  const J = Math.ceil((ARTBOARD / 2 + MARGIN) / (s * (SQ3 / 2))) + 1;
  for (let i = -I; i <= I; i++) {
    for (let j = -J; j <= J; j++) {
      const c = { x: CENTER.x + i * s + (j * s) / 2, y: CENTER.y + j * s * (SQ3 / 2) };
      if (c.x < BOX.x - s || c.x > BOX.x + BOX.w + s || c.y < BOX.y - s || c.y > BOX.y + BOX.h + s) continue;
      out.push(...circleStrokes(c, s));
    }
  }
  return out;
}

const svg = (inner: string): string =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

export const GRIDS: Record<GridType, GridDef> = {
  square: {
    type: 'square',
    name: 'Square',
    min: 2,
    max: 40,
    def: 10,
    densityLabel: 'Cells across',
    icon: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="1"/><path d="M3.5 12h17M12 3.5v17"/>'),
    generate: square,
  },
  diagonals: {
    type: 'diagonals',
    name: 'Square + diagonals',
    min: 2,
    max: 24,
    def: 6,
    densityLabel: 'Cells across',
    icon: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="1"/><path d="M3.5 3.5l17 17M20.5 3.5l-17 17"/>'),
    generate: diagonals,
  },
  triangles: {
    type: 'triangles',
    name: 'Triangles',
    min: 2,
    max: 40,
    def: 8,
    densityLabel: 'Triangles across',
    icon: svg('<path d="M3 20h18L12 4z"/><path d="M12 4v16M7.5 12h9"/>'),
    generate: triangles,
  },
  hexagons: {
    type: 'hexagons',
    name: 'Hexagons',
    min: 2,
    max: 24,
    def: 5,
    densityLabel: 'Hexagons across',
    icon: svg('<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/>'),
    generate: hexagons,
  },
  diamonds: {
    type: 'diamonds',
    name: 'Diamonds',
    min: 2,
    max: 32,
    def: 8,
    densityLabel: 'Diamonds across',
    icon: svg('<path d="M12 3l9 9-9 9-9-9z"/><path d="M3 12h18M12 3v18"/>'),
    generate: diamonds,
  },
  bricks: {
    type: 'bricks',
    name: 'Bricks',
    min: 2,
    max: 40,
    def: 8,
    densityLabel: 'Rows',
    icon: svg('<rect x="3.5" y="5" width="17" height="14" rx="1"/><path d="M3.5 12h17M12 5v7M8 12v7M16 12v7"/>'),
    generate: bricks,
  },
  'circle-square': {
    type: 'circle-square',
    name: 'Circles in squares',
    min: 2,
    max: 24,
    def: 4,
    densityLabel: 'Cells across',
    icon: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="1"/><circle cx="12" cy="12" r="7.5"/>'),
    generate: circleSquare,
  },
  golden: {
    type: 'golden',
    name: 'Golden circles',
    min: 3,
    max: 8,
    def: 6,
    densityLabel: 'Rings',
    icon: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.5"/><circle cx="12" cy="12" r="2"/>'),
    generate: golden,
  },
  flower: {
    type: 'flower',
    name: 'Flower of life',
    min: 3,
    max: 10,
    def: 4,
    densityLabel: 'Density',
    icon: svg('<circle cx="12" cy="9" r="6"/><circle cx="9" cy="14.5" r="6"/><circle cx="15" cy="14.5" r="6"/>'),
    generate: flower,
  },
  iso: {
    type: 'iso',
    name: 'Isometric',
    min: 2,
    max: 20,
    def: 4,
    densityLabel: 'Hexagons across',
    icon: svg('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12L4 7.5M12 12v9"/>'),
    generate: iso,
  },
};

export const GRID_LIST: GridDef[] = Object.values(GRIDS);

/** Generates a layer's strokes and applies its rotation (about the artboard centre) and offset. */
export function layerStrokes(layer: { type: GridType; density: number; rotation: number; x: number; y: number }): Stroke[] {
  const rot = (layer.rotation * Math.PI) / 180;
  const dx = layer.x;
  const dy = layer.y;
  const identity = rot === 0 && dx === 0 && dy === 0;
  const strokes = GRIDS[layer.type].generate(layer.density);
  if (identity) return strokes;
  const map = (p: Pt): Pt => {
    const r = rot ? rotateAround(p, CENTER, rot) : p;
    return add(r, { x: dx, y: dy });
  };
  return strokes.map((s) => transformStroke(s, map));
}
