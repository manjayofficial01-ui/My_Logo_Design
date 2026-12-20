import { type Cubic, arcToCubics, cubicPoint } from '../engine/bezier';
import type { Pt } from '../engine/math';
import { type Seg, openSegmentsPath, segmentsPath } from '../engine/region';
import { arcCircle } from '../engine/stroke';
import { BEZIER, LINE } from '../engine/types';
import type { Arrangement } from '../engine/types';
import { collectExport } from '../export/geometry';
import { escapeXml } from '../export/svg';
import type { CellStyle, LogoDocument } from '../model/document';
import { grayscale, normalizeHex, reverseInk } from './color';
import { DELIVERY_VARIANTS, VARIANT_LABEL, type DeliveryVariant } from './types';

/**
 * Turns the live logo document into delivery artwork: tight-cropped,
 * transparent SVGs for every colour variant. Nothing is uploaded or copied by
 * hand — the same planar arrangement and merged paths used by the editor's
 * exporter are re-serialised against the artwork's own bounding box.
 */

export interface DeliveryArtwork {
  svg: string;
  ratio: number;
  width: number;
  height: number;
  /** Colours actually used in this variant (after the ink transform). */
  colors: string[];
  /** Colour usage measured on the full-colour source; identical for every variant. */
  weightedColors: Array<{ color: string; weight: number }>;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const emptyBox = (): Box => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
const isFiniteBox = (b: Box): boolean => Number.isFinite(b.x0) && Number.isFinite(b.y0) && b.x1 >= b.x0 && b.y1 >= b.y0;
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

function addPoint(b: Box, p: Pt): void {
  if (p.x < b.x0) b.x0 = p.x;
  if (p.y < b.y0) b.y0 = p.y;
  if (p.x > b.x1) b.x1 = p.x;
  if (p.y > b.y1) b.y1 = p.y;
}

/** Tight bounding box of a cubic: endpoints plus the roots of B'(t) on each axis. */
function addCubic(b: Box, c: Cubic): void {
  addPoint(b, c.p);
  addPoint(b, c.q);
  for (const axis of ['x', 'y'] as const) {
    const A = axis === 'x' ? c.c1.x - c.p.x : c.c1.y - c.p.y;
    const B = axis === 'x' ? c.c2.x - c.c1.x : c.c2.y - c.c1.y;
    const C = axis === 'x' ? c.q.x - c.c2.x : c.q.y - c.c2.y;
    // B'(t)/3 = A(1-t)^2 + 2B(1-t)t + C t^2 = (A-2B+C)t^2 + 2(B-A)t + A
    const a = A - 2 * B + C;
    const bb = 2 * (B - A);
    const cc = A;
    const ts: number[] = [];
    if (Math.abs(a) < 1e-12) {
      if (Math.abs(bb) > 1e-12) ts.push(-cc / bb);
    } else {
      const disc = bb * bb - 4 * a * cc;
      if (disc >= 0) {
        const root = Math.sqrt(disc);
        ts.push((-bb + root) / (2 * a), (-bb - root) / (2 * a));
      }
    }
    for (const t of ts) if (t > 0 && t < 1) addPoint(b, cubicPoint(c, t));
  }
}

/** Bounding box of a run of segments, optionally expanded by half a stroke width. */
export function segmentsBBox(segs: Seg[], strokeWidth = 0): Box {
  const b = emptyBox();
  for (const s of segs) {
    if (s.kind === LINE) {
      addPoint(b, s.p);
      addPoint(b, s.q);
    } else if (s.kind === BEZIER) {
      if (s.c1 && s.c2) addCubic(b, { p: s.p, c1: s.c1, c2: s.c2, q: s.q });
      else {
        addPoint(b, s.p);
        addPoint(b, s.q);
      }
    } else {
      for (const c of arcToCubics(arcCircle(s.p, s.q, s.sweep))) addCubic(b, c);
    }
  }
  if (isFiniteBox(b) && strokeWidth > 0) {
    const half = strokeWidth / 2;
    b.x0 -= half;
    b.y0 -= half;
    b.x1 += half;
    b.y1 += half;
  }
  return b;
}

function mergeBox(target: Box, src: Box): void {
  if (!isFiniteBox(src)) return;
  if (src.x0 < target.x0) target.x0 = src.x0;
  if (src.y0 < target.y0) target.y0 = src.y0;
  if (src.x1 > target.x1) target.x1 = src.x1;
  if (src.y1 > target.y1) target.y1 = src.y1;
}

/** Maps one ink colour into the requested variant. */
export function transformInk(color: string, variant: DeliveryVariant): string {
  const hex = normalizeHex(color) ?? '#171717';
  switch (variant) {
    case 'color':
      return hex;
    case 'black':
      return '#000000';
    case 'white':
      return '#ffffff';
    case 'gray':
      return grayscale(hex);
    case 'reverse':
      return reverseInk(hex);
  }
}

interface StrokeGroup {
  color: string;
  width: number;
  loops: Seg[][];
}

interface ShapeGroup {
  color: string;
  width: number;
  segs: Seg[];
}

const fmtWidth = (v: number): string => String(r3(v));

/**
 * Builds one variant of the current document as a tight-cropped SVG.
 * Returns null when the document has no visible artwork to deliver.
 */
export function buildDeliveryArtwork(
  doc: LogoDocument,
  arr: Arrangement,
  styles: Map<number, CellStyle>,
  variant: DeliveryVariant,
  opts: { title?: string } = {},
): DeliveryArtwork | null {
  const x = collectExport(doc, arr, styles, { grid: false });
  if (!x.fills.length && !x.strokes.length && !x.shapes.length) return null;

  // Source colour usage, measured before any ink transform.
  const usage = new Map<string, number>();
  const count = (color: string): void => {
    const hex = normalizeHex(color);
    if (hex) usage.set(hex, (usage.get(hex) ?? 0) + 1);
  };
  for (const f of x.fills) count(f.color);
  for (const s of x.strokes) count(s.color);
  for (const s of x.shapes) count(s.color);
  const weightedColors = [...usage].map(([color, weight]) => ({ color, weight })).sort((a, b) => b.weight - a.weight);

  // Transform inks, merging groups that collapse to the same colour (monochrome variants).
  const fills = new Map<string, Seg[][]>();
  for (const f of x.fills) {
    const color = transformInk(f.color, variant);
    const list = fills.get(color);
    if (list) list.push(...f.loops);
    else fills.set(color, [...f.loops]);
  }
  const strokes = new Map<string, StrokeGroup>();
  for (const s of x.strokes) {
    const color = transformInk(s.color, variant);
    const key = `${color}|${s.width}`;
    const g = strokes.get(key);
    if (g) g.loops.push(...s.loops);
    else strokes.set(key, { color, width: s.width, loops: [...s.loops] });
  }
  const shapes: ShapeGroup[] = x.shapes.map((s) => ({ color: transformInk(s.color, variant), width: s.width, segs: s.segs }));

  // Tight bounds of every drawn element, including half stroke widths.
  const box = emptyBox();
  for (const loops of fills.values()) for (const loop of loops) mergeBox(box, segmentsBBox(loop));
  for (const g of strokes.values()) for (const loop of g.loops) mergeBox(box, segmentsBBox(loop, g.width));
  for (const g of shapes) mergeBox(box, segmentsBBox(g.segs, g.width));
  if (!isFiniteBox(box)) return null;

  const bw = box.x1 - box.x0;
  const bh = box.y1 - box.y0;
  if (bw <= 1e-9 || bh <= 1e-9) return null;
  const pad = Math.max(0.25, Math.max(bw, bh) * 0.002);
  const vx = box.x0 - pad;
  const vy = box.y0 - pad;
  const vw = bw + pad * 2;
  const vh = bh + pad * 2;
  const ratio = vw / vh;

  const body: string[] = [];
  for (const [color, loops] of fills) {
    body.push(`  <path fill="${color}" fill-rule="evenodd" d="${loops.map((l) => segmentsPath(l)).join('')}"/>`);
  }
  for (const g of strokes.values()) {
    body.push(
      `  <path fill="none" stroke="${g.color}" stroke-width="${fmtWidth(g.width)}" stroke-linejoin="round" stroke-linecap="round" d="${g.loops.map((l) => segmentsPath(l)).join('')}"/>`,
    );
  }
  for (const g of shapes) {
    if (!g.segs.length) continue;
    const d = openSegmentsPath(g.segs);
    const s = g.segs[0];
    const e = g.segs[g.segs.length - 1];
    const closed = Math.abs(s.p.x - e.q.x) < 1e-9 && Math.abs(s.p.y - e.q.y) < 1e-9;
    body.push(
      `  <path fill="none" stroke="${g.color}" stroke-width="${fmtWidth(g.width)}" stroke-linecap="round" stroke-linejoin="round" d="${d}${closed ? 'Z' : ''}"/>`,
    );
  }

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${r3(vw)}" height="${r3(vh)}" viewBox="${r3(vx)} ${r3(vy)} ${r3(vw)} ${r3(vh)}">`,
    `  <title>${escapeXml(opts.title ?? 'Logo artwork')}</title>`,
    `  <desc>Logo artwork prepared for client delivery</desc>`,
    ...body,
    `</svg>`,
    '',
  ].join('\n');

  const colors = [...new Set([...fills.keys(), ...[...strokes.values()].map((g) => g.color), ...shapes.map((g) => g.color)])];
  return { svg, ratio, width: vw, height: vh, colors, weightedColors };
}

/** UTF-8 safe base64 data URL for an SVG string. */
export function svgDataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 16384) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  }
  return 'data:image/svg+xml;base64,' + btoa(binary);
}

export interface PrimaryArtwork {
  variants: Record<DeliveryVariant, { svg: string; ratio: number; dataUrl: string }>;
  /** Source colour usage for palette derivation. */
  weightedColors: Array<{ color: string; weight: number }>;
  /** Colours used in each derived variant, for contrast preflight. */
  variantColors: Record<DeliveryVariant, string[]>;
}

/** Derives all five variants of the primary composition from the live document. */
export function buildPrimaryArtwork(
  doc: LogoDocument,
  arr: Arrangement,
  styles: Map<number, CellStyle>,
  titlePrefix = 'Primary',
): PrimaryArtwork | null {
  const variants = {} as PrimaryArtwork['variants'];
  const variantColors = {} as Record<DeliveryVariant, string[]>;
  let weightedColors: PrimaryArtwork['weightedColors'] = [];
  for (const variant of DELIVERY_VARIANTS) {
    const art = buildDeliveryArtwork(doc, arr, styles, variant, { title: `${titlePrefix} — ${VARIANT_LABEL[variant]}` });
    if (!art) return null;
    variants[variant] = { svg: art.svg, ratio: art.ratio, dataUrl: svgDataUrl(art.svg) };
    variantColors[variant] = art.colors;
    if (variant === 'color') weightedColors = art.weightedColors;
  }
  return { variants, weightedColors, variantColors };
}
