import { colorDetails } from './color';
import { safeFont } from './config';
import { VARIANT_LABEL, type DeliveryComposition, type DeliveryConfig } from './types';

/** Plain-text and machine-readable deliverables that accompany the artwork. */

export function buildReadme(config: DeliveryConfig, compositions: DeliveryComposition[]): string {
  const c = config;
  const lines: string[] = [];
  const add = (...xs: string[]): void => {
    lines.push(...xs);
  };

  add(
    `${c.brand || 'Brand'}`,
    `LOGO DELIVERY — VERSION ${c.version}`,
    `${c.date}`,
    '',
    'START HERE',
    '==========',
    '',
    `Thank you for choosing ${c.designer || 'our studio'}.`,
    '',
    'Open the Brand Guidelines document before using the artwork.',
    'The HTML guidelines open in any web browser and can be printed',
    'or saved as a PDF from the Print button.',
    '',
    'WHICH FILE SHOULD I USE?',
    '=========================',
    '',
  );
  if (c.formats.svg) add('SVG: scalable vector artwork for websites, apps and design software.');
  if (c.formats.png) add('PNG: transparent raster artwork for documents, slide decks and social media.');
  if (c.formats.png && c.sizes.length) add(`PNG longest-edge sizes: ${c.sizes.join(', ')} px.`);
  if (!c.formats.svg && !c.formats.png) add('No artwork formats were selected for this delivery.');
  add(
    '',
    'BACKGROUND SELECTION',
    '====================',
    '',
    `Light: ${VARIANT_LABEL[c.lightVariant]}`,
    `Grey: ${VARIANT_LABEL[c.greyVariant]}`,
    `Dark: ${VARIANT_LABEL[c.darkVariant]}`,
    '',
    'Use only the supplied artwork. If a selected variation is not supplied, request it.',
    '',
    'Minimum logo width:',
    `Digital: ${c.minPx} px`,
    `Print: ${c.minMm} mm`,
    '',
    'Minimum clear space:',
    `${c.clearSpace}% of the tightly cropped artwork height on every side.`,
    '',
    'AVAILABLE ARTWORK',
    '=================',
    '',
    ...compositions.map((comp) => `${comp.name}: ${Object.keys(comp.assets).map((k) => VARIANT_LABEL[k as keyof typeof VARIANT_LABEL]).join(', ') || 'none'}`),
    '',
    'IMPORTANT',
    '=========',
    '',
    'Do not stretch, distort, recolour or recreate the logo.',
    'Preview files with backgrounds are not transparent masters.',
    'Commercial printing may require additional print-ready vector artwork and verified colour specifications.',
    '',
    'CONTACT',
    '=======',
    '',
    c.designer || 'Design Studio',
    c.contact || 'Contact details not supplied',
    '',
    'RIGHTS',
    '======',
    '',
    c.rights || 'Refer to the applicable written agreement and third-party licences.',
    '',
  );
  return lines.join('\n');
}

export function buildCssTokens(config: DeliveryConfig): string {
  const c = config;
  const heading = safeFont(c.headingFont);
  const body = safeFont(c.bodyFont);
  return [
    '/* Brand design tokens — generated for client delivery */',
    ':root {',
    ...c.palette.map((p) => `  --brand-${p.role.toLowerCase()}: ${p.hex};`),
    '',
    `  --brand-font-heading: "${heading}", Arial, sans-serif;`,
    `  --brand-font-body: "${body}", Arial, sans-serif;`,
    `  --brand-heading-weight: ${Number(c.headingWeight) || 700};`,
    `  --brand-body-weight: ${Number(c.bodyWeight) || 400};`,
    `  --brand-logo-min-width: ${c.minPx}px;`,
    `  --brand-clear-space: ${(c.clearSpace / 100).toFixed(2)};`,
    '}',
    '',
  ].join('\n');
}

export function buildPaletteJson(config: DeliveryConfig): string {
  return JSON.stringify(config.palette.map(colorDetails), null, 2);
}

/** Design Tokens Community Group style tokens ($type / $value). */
export function buildDesignTokensJson(config: DeliveryConfig): string {
  const c = config;
  const color: Record<string, unknown> = {};
  for (const p of c.palette) {
    color[p.role.toLowerCase()] = {
      $type: 'color',
      $value: p.hex,
      $description: `${p.role} — ${p.name}`,
    };
  }
  const tokens = {
    color,
    font: {
      heading: { $type: 'fontFamily', $value: [safeFont(c.headingFont), 'Arial', 'sans-serif'] },
      body: { $type: 'fontFamily', $value: [safeFont(c.bodyFont), 'Arial', 'sans-serif'] },
    },
    fontWeight: {
      heading: { $type: 'fontWeight', $value: Number(c.headingWeight) || 700 },
      body: { $type: 'fontWeight', $value: Number(c.bodyWeight) || 400 },
    },
    dimension: {
      'logo-min-width-digital': { $type: 'dimension', $value: { value: c.minPx, unit: 'px' } },
      'logo-min-width-print': { $type: 'dimension', $value: { value: c.minMm, unit: 'mm' } },
    },
  };
  return JSON.stringify(tokens, null, 2);
}

export function buildPrintNotes(config: DeliveryConfig): string {
  return (
    config.printNotes.trim() ||
    'No verified CMYK or spot-colour specification supplied. Confirm conversion, ICC profile and proofing requirements before professional print production.'
  );
}

export function buildFontInfo(config: DeliveryConfig): string {
  const c = config;
  return [
    'HEADING FONT',
    c.headingFont || 'Not specified',
    `Weight: ${c.headingWeight}`,
    '',
    'BODY FONT',
    c.bodyFont || 'Not specified',
    `Weight: ${c.bodyWeight}`,
    '',
    'FONT SOURCE AND LICENSE',
    '',
    c.fontLicense.trim() || 'Confirm licences with the font provider.',
    '',
    'Font binaries are not included automatically. Install or license the fonts',
    'separately before using them in new artwork.',
    '',
  ].join('\n');
}

export function buildRightsText(config: DeliveryConfig): string {
  return (
    config.rights.trim() ||
    'Refer to the signed design agreement. This file does not independently transfer ownership or grant third-party licences. Fonts and third-party assets remain subject to their own licences.'
  );
}

export interface ManifestInput {
  config: DeliveryConfig;
  compositions: DeliveryComposition[];
  generator: string;
  generatedAt: string;
  attachedGuidelinesPDF: boolean;
  preflightWarnings: string[];
  files: Array<{ path: string; bytes: number }>;
}

export function buildManifest(input: ManifestInput): string {
  const c = input.config;
  const manifest = {
    schemaVersion: '1.1',
    projectType: 'client',
    generator: input.generator,
    brand: c.brand,
    tagline: c.tagline,
    description: c.description,
    designer: c.designer,
    contact: c.contact,
    version: c.version,
    date: c.date,
    palette: c.palette,
    typography: {
      headingFont: c.headingFont,
      headingWeight: c.headingWeight,
      bodyFont: c.bodyFont,
      bodyWeight: c.bodyWeight,
      license: c.fontLicense,
    },
    usageRules: {
      clearSpacePercent: c.clearSpace,
      minPx: c.minPx,
      minMm: c.minMm,
      usage: c.usage,
      rights: c.rights,
    },
    backgroundMapping: {
      light: c.lightVariant,
      grey: c.greyVariant,
      dark: c.darkVariant,
      greyColor: c.greyColor,
    },
    exportSettings: {
      formats: c.formats,
      sizes: c.sizes,
      printNotes: c.printNotes,
      attachedGuidelinesPDF: input.attachedGuidelinesPDF,
    },
    compositions: input.compositions.map((comp) => ({
      name: comp.name,
      kind: comp.kind,
      variants: Object.keys(comp.assets),
    })),
    generatedAt: input.generatedAt,
    preflightWarnings: input.preflightWarnings,
    files: input.files,
  };
  return JSON.stringify(manifest, null, 2);
}
