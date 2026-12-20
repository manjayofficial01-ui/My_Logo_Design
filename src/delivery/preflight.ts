import { contrast } from './color';
import {
  type DeliveryComposition,
  type DeliveryConfig,
  type DeliveryVariant,
  type PreflightIssue,
  type PreflightResult,
  VARIANT_LABEL,
} from './types';

export interface PreflightInput {
  config: DeliveryConfig;
  compositions: DeliveryComposition[];
  hasCanvasArtwork: boolean;
  /** Colours used by each derived variant of the primary composition. */
  variantColors: Partial<Record<DeliveryVariant, string[]>>;
}

/** Contrast below this ratio is flagged for review (WCAG non-text minimum). */
export const MIN_CONTRAST = 3;

/**
 * Delivery preflight. Problems block export; warnings ask the designer to
 * confirm before packaging. Unlike a static checklist it also measures the
 * actual derived artwork colours against the mapped backgrounds.
 */
export function runPreflight(input: PreflightInput): PreflightResult {
  const { config, compositions, hasCanvasArtwork, variantColors } = input;
  const problems: PreflightIssue[] = [];
  const warnings: PreflightIssue[] = [];

  const problem = (code: string, message: string): void => {
    problems.push({ code, message });
  };
  const warn = (code: string, message: string): void => {
    warnings.push({ code, message });
  };

  if (!config.brand.trim()) problem('brand', 'Enter a brand name.');
  if (!hasCanvasArtwork) problem('artwork', 'The canvas has no artwork. Fill cells or draw shapes before building a delivery package.');
  if (!config.formats.svg && !config.formats.png) problem('formats', 'Select SVG or PNG delivery.');
  if (config.formats.png && config.sizes.length === 0) problem('sizes', 'Select at least one PNG size.');

  const primary = compositions.find((c) => c.kind === 'primary');
  for (const comp of compositions) {
    if (!Object.keys(comp.assets).length) problem('empty-composition', `${comp.name}: no artwork supplied.`);
  }

  if (!config.contact.trim()) warn('contact', 'No designer contact provided.');
  if (!config.printNotes.trim()) warn('print', 'No verified print specifications.');
  if (!config.fontLicense.trim()) warn('font', 'Font licensing information is missing.');
  if (!config.rights.trim()) warn('rights', 'Confirm ownership with the client agreement.');
  if (config.clearSpace === 0) warn('clear-space', 'Clear space is 0% — the logo has no protected area.');

  for (const comp of compositions) {
    if (!comp.assets.color && Object.keys(comp.assets).length) warn('no-color', `${comp.name}: no full-colour variation.`);
  }

  const lightHex = config.palette.find((p) => p.role === 'Light')?.hex ?? '#ffffff';
  const darkHex = config.palette.find((p) => p.role === 'Dark')?.hex ?? '#101828';

  const mappings: Array<[string, string, DeliveryVariant]> = [
    ['Light', lightHex, config.lightVariant],
    ['Grey', config.greyColor, config.greyVariant],
    ['Dark', darkHex, config.darkVariant],
  ];

  if (primary) {
    for (const [bgName, , key] of mappings) {
      if (!primary.assets[key]) warn('missing-variant', `${bgName} background: ${VARIANT_LABEL[key]} not supplied.`);
    }
    // Measure the derived artwork colours against each mapped background.
    for (const [bgName, bg, key] of mappings) {
      const seen = new Set<string>();
      for (const color of variantColors[key] ?? []) {
        const c = color.toLowerCase();
        if (seen.has(c)) continue;
        seen.add(c);
        const ratio = contrast(c, bg);
        if (ratio < MIN_CONTRAST) {
          warn(
            'contrast',
            `${bgName} background (${bg.toUpperCase()}): ${VARIANT_LABEL[key]} colour ${c.toUpperCase()} has ${ratio.toFixed(2)}:1 contrast — review legibility.`,
          );
        }
      }
    }
  }

  const assetCount = compositions.reduce((n, c) => n + Object.keys(c.assets).length, 0);
  const estimatedPngs = config.formats.png ? assetCount * config.sizes.length : 0;

  return { problems, warnings, assetCount, estimatedPngs };
}
