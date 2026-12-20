import type { PaletteEntry, PaletteRole } from './types';

/**
 * Colour maths for the delivery studio: sRGB conversions, WCAG relative
 * luminance and contrast, ink transforms for the derived logo variants, and
 * automatic palette role assignment from the colours used on the canvas.
 */

export type RGB = [number, number, number];

const HEX = /^#[0-9a-f]{6}$/i;

/** Default dark background the Reverse variant is tuned against. */
export const REVERSE_DARK = '#101828';

export const normalizeHex = (value: unknown): string | null =>
  typeof value === 'string' && HEX.test(value.trim()) ? value.trim().toLowerCase() : null;

export function rgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = (r: number, g: number, b: number): string =>
  '#' +
  [r, g, b]
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

export interface HslFloat {
  /** Hue in degrees, 0–360. */
  h: number;
  /** Saturation 0–1. */
  s: number;
  /** Lightness 0–1. */
  l: number;
}

export function rgbToHsl(r255: number, g255: number, b255: number): HslFloat {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d > 1e-9) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s, l };
}

export function hslToHex(hDeg: number, s: number, l: number): string {
  const h = ((hDeg % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(1, s));
  const lig = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) [r, g] = [c, x];
  else if (hp < 2) [r, g] = [x, c];
  else if (hp < 3) [g, b] = [c, x];
  else if (hp < 4) [g, b] = [x, c];
  else if (hp < 5) [r, b] = [x, c];
  else [r, b] = [c, x];
  const m = lig - c / 2;
  return toHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

/** Rounded HSL triple: [hue 0–360, saturation %, lightness %]. */
export function hsl(hex: string): [number, number, number] {
  const { h, s, l } = rgbToHsl(...rgb(hex));
  return [Math.round(h) % 360, Math.round(s * 100), Math.round(l * 100)];
}

/** WCAG relative luminance of an sRGB colour. */
export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1–21. */
export function contrast(a: string, b: string): number {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function readableText(hex: string): string {
  return contrast(hex, '#ffffff') >= contrast(hex, '#000000') ? '#ffffff' : '#000000';
}

/** Mixes two colours in sRGB space; t = 0 returns a, t = 1 returns b. */
export function mix(a: string, b: string, t: number): string {
  const A = rgb(a);
  const B = rgb(b);
  const k = Math.max(0, Math.min(1, t));
  return toHex(A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k, A[2] + (B[2] - A[2]) * k);
}

/** Converts a colour to the grey with the same perceptual (linear) luminance. */
export function grayscale(hex: string): string {
  const y = luminance(hex);
  const srgb = y <= 0.0031308 ? 12.92 * y : 1.055 * Math.pow(y, 1 / 2.4) - 0.055;
  const g = Math.round(Math.max(0, Math.min(1, srgb)) * 255);
  return toHex(g, g, g);
}

/**
 * Ink transform for the Reverse variant: neutrals become soft white, chromatic
 * colours keep their hue and are lifted until they clear 4.5:1 on a dark
 * background. It is a derived light-ink palette, not a filter or an inversion.
 */
export function reverseInk(hex: string, darkBg: string = REVERSE_DARK): string {
  const { h, s, l } = rgbToHsl(...rgb(hex));
  if (s < 0.18) return luminance(hex) > 0.6 ? '#ffffff' : '#f8fafc';
  const sat = Math.max(s, 0.5);
  let lig = Math.max(l, 0.72);
  let out = hslToHex(h, sat, lig);
  let guard = 0;
  while (contrast(out, darkBg) < 4.5 && lig < 0.92 && guard++ < 24) {
    lig = Math.min(0.92, lig + 0.025);
    out = hslToHex(h, sat, lig);
  }
  return out;
}

const HUE_STOPS: Array<[number, string]> = [
  [15, 'Crimson'],
  [40, 'Amber'],
  [65, 'Gold'],
  [95, 'Lime'],
  [150, 'Emerald'],
  [185, 'Teal'],
  [205, 'Cyan'],
  [230, 'Sky'],
  [255, 'Indigo'],
  [280, 'Violet'],
  [310, 'Purple'],
  [335, 'Magenta'],
  [360, 'Rose'],
];

export function hueName(hue: number): string {
  const h = ((hue % 360) + 360) % 360;
  for (const [stop, name] of HUE_STOPS) if (h < stop) return name;
  return 'Rose';
}

/** A short human name for an auto-detected palette colour. */
export function autoColorName(hex: string): string {
  const { h, s, l } = rgbToHsl(...rgb(hex));
  if (s < 0.18) {
    if (l >= 0.94) return 'Paper';
    if (l <= 0.12) return 'Ink';
    if (l < 0.45) return 'Graphite';
    return 'Mist';
  }
  const base = hueName(h);
  if (l > 0.8) return `Pale ${base}`;
  if (l > 0.62) return `Soft ${base}`;
  if (l < 0.3) return `Deep ${base}`;
  return base;
}

export interface ColorUsage {
  color: string;
  weight: number;
}

/**
 * Assigns the five brand roles from the colours actually used on the canvas.
 * Chromatic colours are ranked by usage; neutral extremes become Dark/Light.
 * Missing chromatic slots fall back to lighter tints of the primary, so a
 * monochrome logo still yields a coherent five-colour system.
 */
export function derivePalette(usage: ColorUsage[]): PaletteEntry[] {
  const totals = new Map<string, number>();
  for (const u of usage) {
    const hex = normalizeHex(u.color);
    if (!hex) continue;
    totals.set(hex, (totals.get(hex) ?? 0) + Math.max(0.01, u.weight));
  }
  const items = [...totals].map(([hex, weight]) => {
    const { h, s, l } = rgbToHsl(...rgb(hex));
    return { hex, weight, h, s, l, lum: luminance(hex) };
  });
  const byWeight = (a: (typeof items)[number], b: (typeof items)[number]): number =>
    b.weight - a.weight || b.s - a.s || a.l - b.l;

  const light = [...items].filter((i) => i.lum > 0.78 && i.s < 0.35).sort((a, b) => b.lum - a.lum)[0]?.hex ?? '#ffffff';
  const darkPool = [...items].filter((i) => i.lum < 0.12).sort((a, b) => a.lum - b.lum);
  const dark = darkPool.find((i) => i.s < 0.55)?.hex ?? darkPool[0]?.hex ?? '#101828';

  const chromatic = items.filter((i) => i.s >= 0.25 && i.l >= 0.15 && i.l <= 0.85 && i.hex !== light && i.hex !== dark).sort(byWeight);
  const primary = chromatic[0]?.hex ?? [...items].filter((i) => i.hex !== light).sort(byWeight)[0]?.hex ?? '#171717';
  const secondary = chromatic[1]?.hex ?? mix(primary, '#ffffff', 0.38);
  const accent = chromatic[2]?.hex ?? mix(primary, '#ffffff', 0.58);

  const slots: Array<[PaletteRole, string]> = [
    ['Primary', primary],
    ['Secondary', secondary],
    ['Accent', accent],
    ['Dark', dark],
    ['Light', light],
  ];
  return slots.map(([role, hex]) => ({ role, name: autoColorName(hex), hex }));
}

export interface ColorDetails {
  role: string;
  name: string;
  hex: string;
  rgb: RGB;
  hsl: [number, number, number];
  contrastWhite: number;
  contrastBlack: number;
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

export function colorDetails(entry: PaletteEntry): ColorDetails {
  return {
    role: entry.role,
    name: entry.name,
    hex: entry.hex.toUpperCase(),
    rgb: rgb(entry.hex),
    hsl: hsl(entry.hex),
    contrastWhite: round2(contrast(entry.hex, '#ffffff')),
    contrastBlack: round2(contrast(entry.hex, '#000000')),
  };
}
