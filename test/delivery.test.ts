import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buildDocArrangement, defaultDocument, internStyle, stylesFromDoc } from '../src/model/document';
import { createRect } from '../src/model/shapes';
import {
  autoColorName,
  colorDetails,
  contrast,
  derivePalette,
  grayscale,
  hsl,
  hslToHex,
  luminance,
  mix,
  normalizeHex,
  reverseInk,
  rgb,
  rgbToHsl,
} from '../src/delivery/color';
import {
  buildDeliveryArtwork,
  buildPrimaryArtwork,
  segmentsBBox,
  svgDataUrl,
  transformInk,
} from '../src/delivery/artwork';
import { defaultConfig, safeFont, sanitizeDeliveryConfig, sanitizeUploads, slug, todayIso } from '../src/delivery/config';
import { GUIDE_CSS, renderGuide, standaloneGuidelinesHtml } from '../src/delivery/guidelines';
import { runPreflight } from '../src/delivery/preflight';
import { assertSvgSource } from '../src/delivery/svgImport';
import { buildCssTokens, buildDesignTokensJson, buildManifest, buildPaletteJson, buildReadme } from '../src/delivery/tokens';
import { crc32, makeZip } from '../src/delivery/zip';
import {
  type DeliveryAsset,
  type DeliveryComposition,
  type DeliveryConfig,
  DELIVERY_VARIANTS,
  type DeliveryVariant,
} from '../src/delivery/types';

function paintedDoc() {
  const doc = defaultDocument();
  doc.name = 'Luma';
  const arr0 = buildDocArrangement(doc);
  let indigo = 0;
  let teal = 0;
  let stroke = 0;
  for (const f of arr0.faces) {
    const c = { x: f.bbox.x + f.bbox.w / 2, y: f.bbox.y + f.bbox.h / 2 };
    if (c.y > 550 && c.y < 900 && c.x > 100 && c.x < 400 && indigo < 4) {
      doc.fills[f.key] = internStyle('#5946e8', null);
      doc.seeds[f.key] = f.seed;
      indigo++;
    } else if (c.y > 550 && c.y < 900 && c.x > 500 && c.x < 900 && teal < 3) {
      doc.fills[f.key] = internStyle('#00ac97', null);
      doc.seeds[f.key] = f.seed;
      teal++;
    } else if (c.y > 100 && c.y < 400 && c.x > 500 && c.x < 900 && stroke < 2) {
      doc.fills[f.key] = internStyle(null, '#171717', 4);
      doc.seeds[f.key] = f.seed;
      stroke++;
    }
  }
  const arr = buildDocArrangement(doc);
  const styles = stylesFromDoc(doc, arr);
  return { doc, arr, styles };
}

function asset(ratio = 2, color = '#5946e8'): DeliveryAsset {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10" fill="${color}"/></svg>`;
  return { svg, ratio, dataUrl: svgDataUrl(svg), source: 'canvas' };
}

function fullComposition(overrides: Partial<DeliveryComposition> = {}): DeliveryComposition {
  const assets: DeliveryComposition['assets'] = {};
  for (const v of DELIVERY_VARIANTS) assets[v] = asset(2);
  return { id: 'primary', name: 'Primary', kind: 'primary', assets, ...overrides };
}

describe('delivery colour maths', () => {
  it('validates and normalises hex colours', () => {
    expect(normalizeHex(' #AABBCC ')).toBe('#aabbcc');
    expect(normalizeHex('#abc')).toBeNull();
    expect(normalizeHex('red')).toBeNull();
    expect(normalizeHex(null)).toBeNull();
  });

  it('computes WCAG luminance and contrast', () => {
    expect(luminance('#000000')).toBe(0);
    expect(luminance('#ffffff')).toBeCloseTo(1, 6);
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#5946e8', '#5946e8')).toBeCloseTo(1, 6);
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(contrast('#000000', '#ffffff'), 9);
  });

  it('converts between RGB and HSL', () => {
    expect(rgb('#5946e8')).toEqual([89, 70, 232]);
    const { h, s, l } = rgbToHsl(89, 70, 232);
    expect(Math.round(h)).toBe(247);
    expect(hslToHex(h, s, l)).toBe('#5946e8');
    expect(hsl('#5946e8')).toEqual([247, 78, 59]);
    expect(hslToHex(0, 1, 0.5)).toBe('#ff0000');
    expect(hslToHex(120, 1, 0.25)).toBe('#008000');
  });

  it('mixes and greyscales predictably', () => {
    expect(mix('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mix('#000000', '#ffffff', 1)).toBe('#ffffff');
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(grayscale('#000000')).toBe('#000000');
    expect(grayscale('#ffffff')).toBe('#ffffff');
    const g = rgb(grayscale('#5946e8'));
    expect(g[0]).toBe(g[1]);
    expect(g[1]).toBe(g[2]);
  });

  it('derives a reverse ink that clears 4.5:1 on a dark background', () => {
    expect(reverseInk('#171717')).toBe('#f8fafc');
    expect(reverseInk('#ffffff')).toBe('#ffffff');
    for (const c of ['#5946e8', '#00ac97', '#ef4444', '#f59e0b', '#0ea5e9']) {
      const rev = reverseInk(c);
      expect(contrast(rev, '#101828')).toBeGreaterThanOrEqual(4.5);
      const channels = rgb(rev);
      expect(new Set(channels).size).toBeGreaterThan(1);
    }
    expect(contrast('#ffffff', '#101828')).toBeGreaterThan(15);
  });

  it('transforms ink per variant', () => {
    expect(transformInk('#5946e8', 'color')).toBe('#5946e8');
    expect(transformInk('#5946e8', 'black')).toBe('#000000');
    expect(transformInk('#5946e8', 'white')).toBe('#ffffff');
    expect(transformInk('#5946e8', 'gray')).toBe(grayscale('#5946e8'));
    expect(transformInk('#5946e8', 'reverse')).toBe(reverseInk('#5946e8'));
  });

  it('names colours by hue and lightness', () => {
    expect(autoColorName('#5946e8')).toBe('Indigo');
    expect(autoColorName('#171717')).toBe('Ink');
    expect(autoColorName('#ffffff')).toBe('Paper');
    expect(autoColorName('#00ac97')).toBe('Teal');
    // Tints of the same hue get distinct names so the palette table stays readable.
    expect(autoColorName('#928cef')).toBe('Soft Indigo');
    expect(autoColorName('#b5b1f4')).toBe('Pale Indigo');
    expect(autoColorName('#1f1a5c')).toBe('Deep Indigo');
  });

  it('assigns palette roles from usage', () => {
    const palette = derivePalette([
      { color: '#5946e8', weight: 4 },
      { color: '#00ac97', weight: 3 },
      { color: '#171717', weight: 2 },
      { color: '#ffffff', weight: 1 },
    ]);
    expect(palette.map((p) => p.role)).toEqual(['Primary', 'Secondary', 'Accent', 'Dark', 'Light']);
    expect(palette[0].hex).toBe('#5946e8');
    expect(palette[1].hex).toBe('#00ac97');
    expect(palette[2].hex).toBe(mix('#5946e8', '#ffffff', 0.58));
    expect(palette[3].hex).toBe('#171717');
    expect(palette[4].hex).toBe('#ffffff');
  });

  it('still yields five coherent roles for monochrome and empty input', () => {
    const mono = derivePalette([{ color: '#171717', weight: 10 }]);
    expect(mono).toHaveLength(5);
    expect(mono[0].hex).toBe('#171717');
    expect(mono[3].hex).toBe('#171717');
    expect(mono[4].hex).toBe('#ffffff');
    expect(mono[1].hex).toBe(mix('#171717', '#ffffff', 0.38));
    for (const p of mono) expect(normalizeHex(p.hex)).not.toBeNull();

    const empty = derivePalette([]);
    expect(empty).toHaveLength(5);
    for (const p of empty) expect(normalizeHex(p.hex)).not.toBeNull();
  });

  it('reports detailed colour values', () => {
    const d = colorDetails({ role: 'Primary', name: 'Indigo', hex: '#5946e8' });
    expect(d.hex).toBe('#5946E8');
    expect(d.rgb).toEqual([89, 70, 232]);
    expect(d.hsl).toEqual([247, 78, 59]);
    expect(d.contrastWhite).toBeGreaterThan(4.5);
    expect(d.contrastBlack).toBeGreaterThan(1);
  });
});

describe('delivery artwork derivation', () => {
  it('returns null for an empty document', () => {
    const doc = defaultDocument();
    const arr = buildDocArrangement(doc);
    expect(buildDeliveryArtwork(doc, arr, stylesFromDoc(doc, arr), 'color')).toBeNull();
    expect(buildPrimaryArtwork(doc, arr, stylesFromDoc(doc, arr))).toBeNull();
  });

  it('produces a tight, transparent, true-vector SVG from the live document', () => {
    const { doc, arr, styles } = paintedDoc();
    const art = buildDeliveryArtwork(doc, arr, styles, 'color', { title: 'Luma — Primary' });
    expect(art).not.toBeNull();
    if (!art) return;
    expect(art.svg).toContain('viewBox="');
    expect(art.svg).toContain('fill="#5946e8"');
    expect(art.svg).toContain('fill="#00ac97"');
    expect(art.svg).toContain('stroke="#171717"');
    expect(art.svg).toContain('fill-rule="evenodd"');
    expect(art.svg).not.toContain('<rect');
    expect(art.svg).toContain('<title>Luma — Primary</title>');
    const vb = /viewBox="([^"]+)"/.exec(art.svg)![1].split(' ').map(Number);
    expect(vb[2]).toBeLessThan(1000);
    expect(vb[3]).toBeLessThan(1000);
    expect(art.ratio).toBeCloseTo(vb[2] / vb[3], 6);
    expect(art.weightedColors[0].color).toBe('#5946e8');
    expect(art.colors.sort()).toEqual(['#00ac97', '#171717', '#5946e8']);
  });

  it('merges every ink into one compound path for black and white', () => {
    const { doc, arr, styles } = paintedDoc();
    for (const variant of ['black', 'white'] as const) {
      const art = buildDeliveryArtwork(doc, arr, styles, variant);
      expect(art).not.toBeNull();
      if (!art) continue;
      const target = variant === 'black' ? '#000000' : '#ffffff';
      expect(art.colors).toEqual([target]);
      expect(art.svg.match(new RegExp(`<path fill="${target}"`, 'g'))).toHaveLength(1);
      expect(art.svg).not.toContain('#5946e8');
      expect(art.svg).not.toContain('#00ac97');
      expect(art.svg).not.toContain('#171717');
    }
  });

  it('keeps tonal order for grayscale and lifts ink for reverse', () => {
    const { doc, arr, styles } = paintedDoc();
    const gray = buildDeliveryArtwork(doc, arr, styles, 'gray');
    expect(gray).not.toBeNull();
    if (gray) {
      for (const c of gray.colors) {
        const ch = rgb(c);
        expect(ch[0]).toBe(ch[1]);
        expect(ch[1]).toBe(ch[2]);
      }
      expect(gray.colors).toContain(grayscale('#5946e8'));
    }
    const reverse = buildDeliveryArtwork(doc, arr, styles, 'reverse');
    expect(reverse).not.toBeNull();
    if (reverse) {
      expect(reverse.colors).toContain('#f8fafc');
      for (const c of reverse.colors) expect(contrast(c, '#101828')).toBeGreaterThanOrEqual(4.5);
      expect(reverse.colors).not.toContain('#171717');
    }
  });

  it('includes shape outlines and expands bounds by half the stroke width', () => {
    const { doc, arr, styles } = paintedDoc();
    const base = buildDeliveryArtwork(doc, arr, styles, 'color');
    doc.shapes.push(createRect(950, 20, 40, 40, { color: '#ef4444', width: 6 }));
    const arr2 = buildDocArrangement(doc);
    const styles2 = stylesFromDoc(doc, arr2);
    const withShape = buildDeliveryArtwork(doc, arr2, styles2, 'color');
    expect(withShape).not.toBeNull();
    if (!withShape || !base) return;
    expect(withShape.svg).toContain('stroke="#ef4444"');
    expect(withShape.svg).toContain('stroke-linecap="round"');
    const vb = /viewBox="([^"]+)"/.exec(withShape.svg)![1].split(' ').map(Number);
    // The shape reaches x = 993 (950 + 40 + half of 6) plus the small artwork pad.
    expect(vb[0] + vb[2]).toBeGreaterThan(993);
    expect(vb[0] + vb[2]).toBeLessThan(996);
  });

  it('computes tight bounding boxes for lines, curves and arcs', () => {
    const line = segmentsBBox([{ kind: 0, p: { x: 0, y: 0 }, q: { x: 10, y: 5 }, sweep: 0, c1: null, c2: null }]);
    expect(line).toEqual({ x0: 0, y0: 0, x1: 10, y1: 5 });
    // A cubic whose control points overshoot the curve's true extent.
    const cubic = segmentsBBox([
      { kind: 2, p: { x: 0, y: 0 }, c1: { x: 0, y: 10 }, c2: { x: 10, y: 10 }, q: { x: 10, y: 0 }, sweep: 0 },
    ]);
    expect(cubic.y1).toBeCloseTo(7.5, 6);
    expect(cubic.x0).toBe(0);
    expect(cubic.x1).toBe(10);
    // The semicircle drawn with a positive sweep passes through (5, 0); pad by 1 for the stroke.
    const arc = segmentsBBox([{ kind: 1, p: { x: 0, y: 5 }, q: { x: 10, y: 5 }, sweep: Math.PI, c1: null, c2: null }], 2);
    expect(arc.y0).toBeCloseTo(-1, 3);
    expect(arc.y1).toBeCloseTo(6, 3);
  });

  it('derives all five variants for the primary composition', () => {
    const { doc, arr, styles } = paintedDoc();
    const primary = buildPrimaryArtwork(doc, arr, styles, 'Luma');
    expect(primary).not.toBeNull();
    if (!primary) return;
    expect(Object.keys(primary.variants).sort()).toEqual([...DELIVERY_VARIANTS].sort());
    for (const v of DELIVERY_VARIANTS) {
      expect(primary.variants[v].ratio).toBeGreaterThan(0);
      expect(primary.variants[v].dataUrl.startsWith('data:image/svg+xml;base64,')).toBe(true);
      expect(primary.variantColors[v].length).toBeGreaterThan(0);
    }
    expect(primary.variantColors.black).toEqual(['#000000']);
    expect(primary.weightedColors.length).toBe(3);
  });
});

describe('delivery preflight', () => {
  const makeInput = (config: DeliveryConfig, compositions: DeliveryComposition[]) => ({
    config,
    compositions,
    hasCanvasArtwork: true,
    variantColors: {
      color: ['#5946e8', '#0f766e'],
      reverse: [reverseInk('#5946e8'), reverseInk('#0f766e')],
      black: ['#000000'],
      white: ['#ffffff'],
      gray: [grayscale('#5946e8'), grayscale('#0f766e')],
    } as Partial<Record<DeliveryVariant, string[]>>,
  });

  const completeConfig = (): DeliveryConfig => {
    const c = defaultConfig('Luma');
    c.contact = 'design@example.com';
    c.printNotes = 'Pantone 2726 C, coated stock.';
    c.rights = 'Full ownership transfers on final payment.';
    c.palette = derivePalette([
      { color: '#5946e8', weight: 2 },
      { color: '#00ac97', weight: 1 },
      { color: '#171717', weight: 1 },
    ]);
    return c;
  };

  it('passes a complete configuration without problems or warnings', () => {
    const result = runPreflight(makeInput(completeConfig(), [fullComposition()]));
    expect(result.problems).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.assetCount).toBe(5);
    expect(result.estimatedPngs).toBe(15);
  });

  it('flags blocking problems', () => {
    const c = completeConfig();
    c.brand = '   ';
    c.formats = { svg: false, png: false, previews: false };
    const result = runPreflight({ ...makeInput(c, [fullComposition()]), hasCanvasArtwork: false });
    const codes = result.problems.map((p) => p.code);
    expect(codes).toContain('brand');
    expect(codes).toContain('formats');
    expect(codes).toContain('artwork');

    const c2 = completeConfig();
    c2.sizes = [];
    expect(runPreflight(makeInput(c2, [fullComposition()])).problems.map((p) => p.code)).toContain('sizes');
  });

  it('warns about missing metadata and unsupplied mapped variants', () => {
    const c = completeConfig();
    c.contact = '';
    c.printNotes = '';
    c.fontLicense = '';
    c.rights = '';
    c.clearSpace = 0;
    const comp = fullComposition();
    delete comp.assets.reverse;
    const result = runPreflight(makeInput(c, [comp]));
    const codes = result.warnings.map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(['contact', 'print', 'font', 'rights', 'clear-space', 'missing-variant']));
  });

  it('measures derived artwork contrast against mapped backgrounds', () => {
    const c = completeConfig();
    c.lightVariant = 'white';
    const result = runPreflight(makeInput(c, [fullComposition()]));
    const contrastWarnings = result.warnings.filter((w) => w.code === 'contrast');
    expect(contrastWarnings.length).toBe(1);
    expect(contrastWarnings[0].message).toContain('Light background (#FFFFFF)');
    expect(contrastWarnings[0].message).toContain('1.00:1');
  });
});

describe('delivery configuration', () => {
  it('sanitises persisted settings', () => {
    const defaults = defaultConfig('Luma');
    expect(defaults.brand).toBe('Luma');
    expect(defaults.brandAuto).toBe(true);
    expect(defaultConfig('Untitled logo').brand).toBe('');

    const clean = sanitizeDeliveryConfig(
      {
        brand: '  Acme  ',
        brandAuto: false,
        version: '',
        date: 'not-a-date',
        clearSpace: 999,
        minPx: -5,
        minMm: 42,
        lightVariant: 'hologram',
        greyColor: '#ABCDEF',
        palette: [{ role: 'Wrong', name: 'X', hex: '#123456' }],
        formats: { svg: false, png: true, previews: 'yes' },
        sizes: [4096, 999, 512, 512],
        headingWeight: '999',
        bodyWeight: '500',
      },
      'Luma',
    );
    expect(clean.brand).toBe('Acme');
    expect(clean.brandAuto).toBe(false);
    expect(clean.version).toBe('1.0');
    expect(clean.date).toBe(todayIso());
    expect(clean.clearSpace).toBe(100);
    expect(clean.minPx).toBe(1);
    expect(clean.minMm).toBe(42);
    expect(clean.lightVariant).toBe('color');
    expect(clean.greyColor).toBe('#abcdef');
    expect(clean.palette).toEqual([]);
    expect(clean.formats).toEqual({ svg: false, png: true, previews: true });
    expect(clean.sizes).toEqual([512, 4096]);
    expect(clean.headingWeight).toBe('700');
    expect(clean.bodyWeight).toBe('500');

    const bad = sanitizeDeliveryConfig({ palette: [{ hex: 'nope' }, { hex: '#000000' }, { hex: '#000000' }, { hex: '#000000' }, { hex: '#000000' }] }, 'Luma');
    expect(bad.palette).toEqual([]);
    expect(sanitizeDeliveryConfig(null, 'Luma').brand).toBe('Luma');
  });

  it('sanitises uploaded compositions', () => {
    const uploads = sanitizeUploads([
      { name: 'Mark', variants: { color: '<svg/>', bogus: '<svg/>' } },
      { name: 'Empty', variants: {} },
      { name: 'Bad', variants: { color: 42 } },
      'nope',
    ]);
    expect(uploads).toEqual([{ name: 'Mark', variants: { color: '<svg/>' } }]);
  });

  it('builds safe slugs and font names', () => {
    expect(slug('Luma & Co.')).toBe('Luma-Co');
    expect(slug('  ')).toBe('Brand');
    expect(slug('Crème Brûlée')).toBe('Creme-Brulee');
    expect(safeFont("Inter'; color:red")).toBe('Inter colorred');
    expect(safeFont('')).toBe('Arial');
  });
});

describe('delivery documents and tokens', () => {
  const config = (): DeliveryConfig => {
    const c = defaultConfig('Luma');
    c.brand = 'Luma & Co';
    c.tagline = 'Clarity in every direction.';
    c.contact = 'design@example.com';
    c.palette = derivePalette([
      { color: '#5946e8', weight: 3 },
      { color: '#00ac97', weight: 2 },
      { color: '#171717', weight: 1 },
    ]);
    return c;
  };

  it('renders a full guidelines document with escaped text and embedded artwork', () => {
    const c = config();
    const comp = fullComposition();
    const result = renderGuide(c, [comp]);
    expect(result.pages).toBe(14);
    expect(result.html).toContain('Luma &amp; Co');
    expect(result.html).not.toContain('Luma & Co');
    expect(result.html).toContain('data:image/svg+xml;base64,');
    expect(result.html).toContain('Minimum spacing: 25%');
    expect(result.html).toContain('Full Color');
    expect(result.html).toContain('Grayscale');
    expect(result.html).toContain('Clear space');

    const many = [comp, ...Array.from({ length: 4 }, (_, i) => ({ ...fullComposition(), id: `c${i}`, kind: 'upload' as const, name: `Lockup ${i}` }))];
    expect(renderGuide(c, many).pages).toBe(15);
  });

  it('creates a standalone HTML document that carries its own CSS', () => {
    const c = config();
    const guide = renderGuide(c, [fullComposition()]);
    const html = standaloneGuidelinesHtml(c, guide.html);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('@page { size: A4 portrait; margin: 0; }');
    expect(html).toContain('Luma &amp; Co — Brand Guidelines');
    expect(html).toContain('Print / Save as PDF');
    expect(html).toContain(guide.html);
    expect(GUIDE_CSS).toContain('.dlv-guide .page');
  });

  it('builds tokens, palette JSON, README and manifest', () => {
    const c = config();
    const css = buildCssTokens(c);
    expect(css).toContain('--brand-primary: #5946e8;');
    expect(css).toContain('--brand-logo-min-width: 120px;');
    expect(css).toContain('--brand-clear-space: 0.25;');
    expect(css).toContain('--brand-font-heading: "Inter", Arial, sans-serif;');

    const palette = JSON.parse(buildPaletteJson(c)) as Array<{ hex: string; contrastWhite: number; role: string }>;
    expect(palette).toHaveLength(5);
    expect(palette[0].hex).toBe('#5946E8');
    expect(palette[0].contrastWhite).toBeGreaterThan(1);

    const tokens = JSON.parse(buildDesignTokensJson(c)) as Record<string, Record<string, { $type: string; $value: unknown }>>;
    expect(tokens.color.primary.$type).toBe('color');
    expect(tokens.color.primary.$value).toBe('#5946e8');
    expect(tokens.font.heading.$value).toEqual(['Inter', 'Arial', 'sans-serif']);

    const comp = fullComposition();
    const readme = buildReadme(c, [comp]);
    expect(readme).toContain('Luma & Co');
    expect(readme).toContain('PNG longest-edge sizes: 512, 1024, 2048 px.');
    expect(readme).toContain('Primary: Full Color, Reverse, Black, White, Grayscale');

    const manifest = JSON.parse(
      buildManifest({
        config: c,
        compositions: [comp],
        generator: 'My_Logo_Design test',
        generatedAt: '2026-01-01T00:00:00.000Z',
        attachedGuidelinesPDF: false,
        preflightWarnings: [],
        files: [{ path: '00_START-HERE/READ-ME-FIRST.txt', bytes: 10 }],
      }),
    ) as Record<string, unknown>;
    expect(manifest.schemaVersion).toBe('1.1');
    expect(manifest.brand).toBe('Luma & Co');
    expect((manifest.compositions as Array<{ variants: string[] }>)[0].variants).toHaveLength(5);
    expect((manifest.files as Array<{ bytes: number }>)[0].bytes).toBe(10);
  });
});

describe('delivery ZIP writer', () => {
  it('computes the standard CRC-32 check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  interface ParsedEntry {
    name: string;
    method: number;
    crc: number;
    compSize: number;
    size: number;
    flags: number;
    data: Uint8Array;
  }

  function parseZip(bytes: Uint8Array): ParsedEntry[] {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= 0; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    expect(eocd).toBeGreaterThanOrEqual(0);
    const count = view.getUint16(eocd + 10, true);
    let ptr = view.getUint32(eocd + 16, true);
    const out: ParsedEntry[] = [];
    const decoder = new TextDecoder();
    for (let i = 0; i < count; i++) {
      expect(view.getUint32(ptr, true)).toBe(0x02014b50);
      const method = view.getUint16(ptr + 10, true);
      const flags = view.getUint16(ptr + 8, true);
      const crc = view.getUint32(ptr + 16, true);
      const compSize = view.getUint32(ptr + 20, true);
      const size = view.getUint32(ptr + 24, true);
      const nameLen = view.getUint16(ptr + 28, true);
      const localOffset = view.getUint32(ptr + 42, true);
      const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      expect(view.getUint32(localOffset, true)).toBe(0x04034b50);
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtra = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + localNameLen + localExtra;
      const raw = bytes.subarray(start, start + compSize);
      const data = method === 8 ? new Uint8Array(inflateRawSync(raw)) : raw;
      out.push({ name, method, crc, compSize, size, flags, data });
      ptr += 46 + nameLen;
    }
    return out;
  }

  it('packages stored and deflated entries with valid headers', async () => {
    const text = 'Brand guidelines '.repeat(200);
    const binary = new Uint8Array(300).map((_, i) => (i * 37) % 256);
    const zip = await makeZip(
      [
        { path: 'Brand/00_START-HERE/READ-ME-FIRST.txt', data: text },
        { path: 'Brand/02_LOGO-FILES/Mark/PNG/mark_512px.png', data: binary },
        { path: 'Brand/empty.txt', data: '' },
      ],
      { date: new Date(2026, 0, 2, 3, 4, 6) },
    );
    expect(zip.type).toBe('application/zip');
    const bytes = new Uint8Array(await zip.arrayBuffer());
    const entries = parseZip(bytes);
    expect(entries.map((e) => e.name)).toEqual([
      'Brand/00_START-HERE/READ-ME-FIRST.txt',
      'Brand/02_LOGO-FILES/Mark/PNG/mark_512px.png',
      'Brand/empty.txt',
    ]);
    const decoder = new TextDecoder();
    for (const e of entries) {
      expect(e.flags & 0x0800).toBe(0x0800);
      expect(e.crc).toBe(crc32(e.data));
      expect(e.data.length).toBe(e.size);
    }
    expect(decoder.decode(entries[0].data)).toBe(text);
    expect(entries[0].method).toBe(8);
    expect(entries[0].compSize).toBeLessThan(entries[0].size);
    expect(entries[1].method).toBe(0);
    expect(Array.from(entries[1].data)).toEqual(Array.from(binary));
    expect(entries[2].data.length).toBe(0);
  });

  it('can store every entry without compression', async () => {
    const text = 'repeat '.repeat(500);
    const zip = await makeZip([{ path: 'a.txt', data: text }], { compress: false });
    const entries = parseZip(new Uint8Array(await zip.arrayBuffer()));
    expect(entries[0].method).toBe(0);
    expect(entries[0].compSize).toBe(entries[0].size);
    expect(new TextDecoder().decode(entries[0].data)).toBe(text);
  });
});

describe('SVG import guard', () => {
  it('rejects empty, oversized and dangerous XML before parsing', () => {
    expect(() => assertSvgSource('')).toThrow(/empty/i);
    expect(() => assertSvgSource(42)).toThrow();
    expect(() => assertSvgSource('x'.repeat(3_000_001))).toThrow(/3 MB/);
    expect(() => assertSvgSource('<!DOCTYPE svg [<!ENTITY x "y">]><svg/>')).toThrow(/XML declaration/i);
    expect(() => assertSvgSource('<?xml-stylesheet href="a.css"?><svg/>')).toThrow(/XML declaration/i);
    expect(() => assertSvgSource('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10z"/></svg>')).not.toThrow();
  });
});
