import type { ConceptSpec } from './concept';
import { createEllipse } from '../model/shapes';
import type { DesignContext } from './types';

/**
 * Offline stand-in for an AI provider. It reads keywords from the brief and
 * composes concepts from a small library of geometric recipes, so the whole
 * panel (prompt → concepts → editable logos) can be tried without any key.
 */

const ACCENTS = ['#4F46E5', '#0EA5E9', '#10B981', '#F59E0B', '#EF4444', '#EC4899', '#8B5CF6'];

const hash = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const rng = (seed: number): (() => number) => {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

interface Palette {
  bg: string;
  ink: string;
  accent: string;
}

type Recipe = { key: string; words: string[]; make: (p: Palette, r: () => number, name: string) => ConceptSpec };

const L = (type: ConceptSpec['layers'][number]['type'], density: number): ConceptSpec['layers'] => [{ type, density }];

const RECIPES: Recipe[] = [
  {
    key: 'rings',
    words: ['ring', 'orbit', 'circle', 'round', 'target', 'eye', 'radial', 'ripple', 'wave'],
    make: (p, r, name) => ({
      name,
      rationale: 'Concentric bands turn the grid into a calm, centred emblem with a strong focal point.',
      background: p.bg,
      layers: L(r() < 0.5 ? 'hexagons' : 'square', r() < 0.5 ? 5 : 10),
      shapes: [],
      fills: [
        { color: p.ink, when: { ring: [500, 500, 300, 440] } },
        { color: p.accent, when: { ring: [500, 500, 160, 300] } },
        { color: p.ink, when: { circle: [500, 500, 80] } },
      ],
    }),
  },
  {
    key: 'sun',
    words: ['sun', 'sunrise', 'rise', 'dawn', 'horizon', 'sky', 'solar', 'day'],
    make: (p, _r, name) => ({
      name,
      rationale: 'A half disc rising over a horizon line: optimistic, minimal and instantly recognisable.',
      background: p.bg,
      layers: L('square', 10),
      shapes: [createEllipse(500, 560, 240, 240, { color: '#171717', width: 0 })],
      fills: [
        { color: p.accent, when: { rect: [0, 560, 1000, 440] } },
        { color: p.ink, when: { all: [{ circle: [500, 560, 240] }, { rect: [0, 0, 1000, 560] }] } },
      ],
    }),
  },
  {
    key: 'monogram',
    words: ['letter', 'monogram', 'initial', 'brand', 'studio', 'logo', 'mark', 'firm', 'co.', 'company'],
    make: (p, r, name) => {
      const letters: Array<Array<[number, number, number, number]>> = [
        [[300, 200, 80, 600], [300, 200, 400, 80], [300, 460, 320, 80]],
        [[300, 200, 80, 600], [300, 720, 400, 80]],
        [[300, 200, 80, 600], [420, 200, 80, 600], [300, 460, 200, 80]],
        [[300, 200, 400, 80], [460, 200, 80, 600], [300, 720, 400, 80]],
      ];
      const bars = letters[Math.floor(r() * letters.length)];
      return {
        name,
        rationale: 'A block-built letterform locked to the grid: sturdy, architectural and easy to reproduce.',
        background: p.bg,
        layers: L('square', 10),
        shapes: [],
        fills: bars.map((b, i) => ({ color: i === bars.length - 1 ? p.accent : p.ink, when: { rect: [...b] as [number, number, number, number] } })),
      };
    },
  },
  {
    key: 'diagonal',
    words: ['dynamic', 'motion', 'speed', 'diagonal', 'energy', 'bold', 'slash', 'arrow'],
    make: (p, r, name) => ({
      name,
      rationale: 'A diagonal split gives the mark direction and tension, softened by a single round counter-form.',
      background: p.bg,
      layers: r() < 0.5 ? [...L('square', 10), ...L('diagonals', 10)] : L('square', 10),
      shapes: [],
      fills: [
        { color: p.ink, when: { half: [0, 1000, 1000, 0, 'right'] } },
        { color: p.accent, when: { circle: [500, 500, 170] } },
        { color: p.bg, when: { circle: [500, 500, 70] } },
      ],
    }),
  },
  {
    key: 'hex',
    words: ['hex', 'hive', 'bee', 'honey', 'cell', 'cluster', 'crystal', 'gem', 'nut'],
    make: (p, _r, name) => ({
      name,
      rationale: 'A round form grown from the hexagonal grid: organic structure with a technical edge.',
      background: p.bg,
      layers: L('hexagons', 6),
      shapes: [],
      fills: [
        { color: p.ink, when: { circle: [500, 500, 260] } },
        { color: p.accent, when: { circle: [500, 500, 130] } },
      ],
    }),
  },
  {
    key: 'mountain',
    words: ['mountain', 'peak', 'summit', 'alpine', 'trail', 'forest', 'hill', 'outdoor', 'climb', 'nature', 'landscape'],
    make: (p, _r, name) => ({
      name,
      rationale: 'A rising slope and a small disc: landscape reduced to two shapes.',
      background: p.bg,
      layers: L('triangles', 10),
      shapes: [],
      fills: [
        { color: p.ink, when: { half: [0, 840, 1000, 360, 'right'] } },
        { color: p.accent, when: { circle: [700, 300, 90] } },
      ],
    }),
  },
  {
    key: 'frame',
    words: ['frame', 'box', 'window', 'border', 'square', 'arch', 'door', 'gate', 'container', 'package'],
    make: (p, _r, name) => ({
      name,
      rationale: 'A thick frame with a floating core reads as a seal or stamp, trustworthy and compact.',
      background: p.bg,
      layers: L('bricks', 10),
      shapes: [],
      fills: [
        { color: p.accent, when: { rect: [200, 200, 600, 600] } },
        { color: p.bg, when: { rect: [290, 290, 420, 420] } },
        { color: p.ink, when: { circle: [500, 500, 150] } },
      ],
    }),
  },
  {
    key: 'petal',
    words: ['flower', 'petal', 'bloom', 'flora', 'leaf', 'plant', 'garden', 'tea', 'blossom', 'spring'],
    make: (p, _r, name) => ({
      name,
      rationale: 'Alternating sectors on the flower-of-life grid create a pinwheel petal mark.',
      background: p.bg,
      layers: L('flower', 4),
      shapes: [],
      fills: [
        { color: p.ink, when: { circle: [500, 500, 250] } },
        { color: p.accent, when: { any: [{ angle: [500, 500, 0, 45] }, { angle: [500, 500, 90, 45] }, { angle: [500, 500, 180, 45] }, { angle: [500, 500, 270, 45] }] } },
        { color: p.bg, when: { circle: [500, 500, 60] } },
      ],
    }),
  },
];

const NAMES: Record<string, string> = {
  rings: 'Orbit emblem',
  sun: 'Rising sun',
  monogram: 'Monogram block',
  diagonal: 'Diagonal split',
  hex: 'Hex cluster',
  mountain: 'Summit',
  frame: 'Seal',
  petal: 'Pinwheel petal',
};

const norm = (s: string): string => s.toLowerCase();

/** Deterministic for a given brief + count, so retrying gives the same set. */
export function demoConcepts(brief: string, count: number, ctx: DesignContext | null): ConceptSpec[] {
  const r = rng(hash(brief));
  const text = norm(brief);
  const scored = RECIPES.map((recipe) => ({ recipe, score: recipe.words.filter((w) => text.includes(w)).length }))
    .sort((a, b) => b.score - a.score || (r() < 0.5 ? -1 : 1))
    .map((x) => x.recipe);
  const dark = r() < 0.25;
  const accent = ctx && ctx.colours.length ? ctx.colours[Math.min(ctx.colours.length - 1, Math.floor(r() * ctx.colours.length))] : ACCENTS[Math.floor(r() * ACCENTS.length)];
  const palette: Palette = dark ? { bg: '#171717', ink: '#F5F5F5', accent: accent === '#F5F5F5' ? ACCENTS[0] : accent } : { bg: '#FFFFFF', ink: '#171717', accent: accent === '#FFFFFF' ? ACCENTS[1] : accent };
  const out: ConceptSpec[] = [];
  for (let i = 0; i < Math.min(count, RECIPES.length); i++) {
    const recipe = scored[i % scored.length];
    out.push(recipe.make(palette, r, NAMES[recipe.key]));
  }
  return out;
}
