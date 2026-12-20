import {
  DELIVERY_VARIANTS,
  type DeliveryConfig,
  type DeliveryVariant,
  type PaletteEntry,
  PNG_SIZES,
  PALETTE_ROLES,
  type UploadedComposition,
} from './types';
import { normalizeHex } from './color';

const STORAGE_KEY = 'my_logo_design.delivery.v1';

export const DEFAULT_FONT_LICENSE =
  'Inter is used under the SIL Open Font License 1.1. Font binaries are not included in this package; download Inter from rsms.me/inter.';

export function todayIso(now: Date = new Date()): string {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}

/** File-system safe slug: ASCII letters, digits, dot and dash. */
export function slug(value: string): string {
  return (
    String(value ?? '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9.-]+/g, '-')
      .replace(/^\.+|[.-]+$/g, '')
      .replace(/-+/g, '-')
      .slice(0, 80) || 'Brand'
  );
}

/** Font family name restricted to characters that are safe inside CSS quotes. */
export function safeFont(value: string): string {
  return (
    String(value ?? '')
      .replace(/[^a-zA-Z0-9 _-]/g, '')
      .trim() || 'Arial'
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

const WEIGHTS_HEADING = ['400', '500', '600', '700', '800', '900'];
const WEIGHTS_BODY = ['300', '400', '500', '600'];

export function defaultConfig(docName = ''): DeliveryConfig {
  const cleanName = docName.trim();
  return {
    brand: cleanName && cleanName !== 'Untitled logo' ? cleanName : '',
    brandAuto: true,
    tagline: '',
    description: '',
    designer: '',
    contact: '',
    version: '1.0',
    date: todayIso(),
    palette: [],
    paletteAuto: true,
    printNotes: '',
    headingFont: 'Inter',
    headingWeight: '700',
    bodyFont: 'Inter',
    bodyWeight: '400',
    fontLicense: DEFAULT_FONT_LICENSE,
    clearSpace: 25,
    minPx: 120,
    minMm: 30,
    usage: '',
    rights: '',
    lightVariant: 'color',
    greyVariant: 'color',
    darkVariant: 'reverse',
    greyColor: '#e5e7eb',
    formats: { svg: true, png: true, previews: true },
    sizes: [512, 1024, 2048],
    primaryName: 'Primary',
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number, fallback = ''): string => (typeof v === 'string' ? v.slice(0, max) : fallback);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const clampNum = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
const isVariant = (v: unknown): v is DeliveryVariant => typeof v === 'string' && (DELIVERY_VARIANTS as readonly string[]).includes(v);

export function sanitizePalette(raw: unknown): PaletteEntry[] {
  if (!Array.isArray(raw) || raw.length !== PALETTE_ROLES.length) return [];
  const out: PaletteEntry[] = [];
  for (let i = 0; i < PALETTE_ROLES.length; i++) {
    const item = raw[i];
    if (!isRecord(item)) return [];
    const hex = normalizeHex(item.hex);
    if (!hex) return [];
    const role = PALETTE_ROLES[i];
    out.push({ role, hex, name: str(item.name, 45, role) || role });
  }
  return out;
}

/** Validates persisted delivery settings (localStorage may be stale or tampered with). */
export function sanitizeDeliveryConfig(raw: unknown, docName = ''): DeliveryConfig {
  const base = defaultConfig(docName);
  if (!isRecord(raw)) return base;

  const date = typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) && !Number.isNaN(Date.parse(raw.date)) ? raw.date : base.date;
  const headingWeight = typeof raw.headingWeight === 'string' && WEIGHTS_HEADING.includes(raw.headingWeight) ? raw.headingWeight : base.headingWeight;
  const bodyWeight = typeof raw.bodyWeight === 'string' && WEIGHTS_BODY.includes(raw.bodyWeight) ? raw.bodyWeight : base.bodyWeight;

  const formatsRaw = isRecord(raw.formats) ? raw.formats : {};
  const formats = {
    svg: bool(formatsRaw.svg, base.formats.svg),
    png: bool(formatsRaw.png, base.formats.png),
    previews: bool(formatsRaw.previews, base.formats.previews),
  };

  const sizes = Array.isArray(raw.sizes)
    ? [...new Set(raw.sizes.filter((n): n is number => typeof n === 'number' && (PNG_SIZES as readonly number[]).includes(n)))].sort((a, b) => a - b)
    : base.sizes;

  const palette = sanitizePalette(raw.palette);

  return {
    brand: str(raw.brand, 60, base.brand).trim(),
    brandAuto: bool(raw.brandAuto, base.brandAuto),
    tagline: str(raw.tagline, 120),
    description: str(raw.description, 550),
    designer: str(raw.designer, 80),
    contact: str(raw.contact, 120),
    version: str(raw.version, 20, base.version).trim() || base.version,
    date,
    palette: palette.length ? palette : base.palette,
    paletteAuto: bool(raw.paletteAuto, base.paletteAuto),
    printNotes: str(raw.printNotes, 400),
    headingFont: str(raw.headingFont, 70, base.headingFont),
    headingWeight,
    bodyFont: str(raw.bodyFont, 70, base.bodyFont),
    bodyWeight,
    fontLicense: str(raw.fontLicense, 400, base.fontLicense),
    clearSpace: Math.round(clampNum(raw.clearSpace, 0, 100, base.clearSpace)),
    minPx: Math.round(clampNum(raw.minPx, 1, 5000, base.minPx)),
    minMm: Math.round(clampNum(raw.minMm, 1, 1000, base.minMm)),
    usage: str(raw.usage, 400),
    rights: str(raw.rights, 500),
    lightVariant: isVariant(raw.lightVariant) ? raw.lightVariant : base.lightVariant,
    greyVariant: isVariant(raw.greyVariant) ? raw.greyVariant : base.greyVariant,
    darkVariant: isVariant(raw.darkVariant) ? raw.darkVariant : base.darkVariant,
    greyColor: normalizeHex(raw.greyColor) ?? base.greyColor,
    formats,
    sizes,
    primaryName: str(raw.primaryName, 45, base.primaryName).trim() || base.primaryName,
  };
}

export function sanitizeUploads(raw: unknown): UploadedComposition[] {
  if (!Array.isArray(raw)) return [];
  const out: UploadedComposition[] = [];
  for (const item of raw.slice(0, 11)) {
    if (!isRecord(item)) continue;
    const variants: UploadedComposition['variants'] = {};
    const vRaw = isRecord(item.variants) ? item.variants : {};
    for (const key of DELIVERY_VARIANTS) {
      const svg = vRaw[key];
      if (typeof svg === 'string' && svg.length > 0 && svg.length <= 3_000_000) variants[key] = svg;
    }
    if (!Object.keys(variants).length) continue;
    out.push({ name: str(item.name, 45, 'Composition').trim() || 'Composition', variants });
  }
  return out;
}

export interface StoredDelivery {
  config: DeliveryConfig;
  uploads: UploadedComposition[];
}

export function loadDeliveryState(docName = ''): StoredDelivery {
  const fallback: StoredDelivery = { config: defaultConfig(docName), uploads: [] };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return fallback;
    return { config: sanitizeDeliveryConfig(parsed.config, docName), uploads: sanitizeUploads(parsed.uploads) };
  } catch {
    return fallback;
  }
}

/** Persists settings and uploads. If storage is full, uploads are dropped before giving up. */
export function saveDeliveryState(state: StoredDelivery): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ config: state.config, uploads: [] }));
      return true;
    } catch {
      return false;
    }
  }
}
