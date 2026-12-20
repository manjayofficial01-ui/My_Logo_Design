/** Shared types for the client delivery studio. */

export const DELIVERY_VARIANTS = ['color', 'reverse', 'black', 'white', 'gray'] as const;
export type DeliveryVariant = (typeof DELIVERY_VARIANTS)[number];

export const VARIANT_LABEL: Record<DeliveryVariant, string> = {
  color: 'Full Color',
  reverse: 'Reverse',
  black: 'Black',
  white: 'White',
  gray: 'Grayscale',
};

export const PALETTE_ROLES = ['Primary', 'Secondary', 'Accent', 'Dark', 'Light'] as const;
export type PaletteRole = (typeof PALETTE_ROLES)[number];

export interface PaletteEntry {
  role: PaletteRole;
  name: string;
  hex: string;
}

/** Longest-edge PNG sizes offered in the export settings (px). */
export const PNG_SIZES = [64, 128, 256, 512, 1024, 2048, 4096] as const;

/** One ready-to-deliver artwork file. */
export interface DeliveryAsset {
  /** Sanitised or derived SVG with a tight viewBox and transparent background. */
  svg: string;
  /** width / height of the artwork. */
  ratio: number;
  /** Base64 data URL for previews, the guidelines document and rasterising. */
  dataUrl: string;
  source: 'canvas' | 'upload';
}

export type VariantAssets = Partial<Record<DeliveryVariant, DeliveryAsset>>;

export interface DeliveryComposition {
  id: string;
  name: string;
  kind: 'primary' | 'upload';
  assets: VariantAssets;
}

export interface DeliveryFormats {
  svg: boolean;
  png: boolean;
  previews: boolean;
}

export interface DeliveryConfig {
  brand: string;
  /** While true the brand name follows the document name. */
  brandAuto: boolean;
  tagline: string;
  description: string;
  designer: string;
  contact: string;
  version: string;
  /** YYYY-MM-DD */
  date: string;
  palette: PaletteEntry[];
  /** While true the palette follows the colours on the canvas. */
  paletteAuto: boolean;
  printNotes: string;
  headingFont: string;
  headingWeight: string;
  bodyFont: string;
  bodyWeight: string;
  fontLicense: string;
  clearSpace: number;
  minPx: number;
  minMm: number;
  usage: string;
  rights: string;
  lightVariant: DeliveryVariant;
  greyVariant: DeliveryVariant;
  darkVariant: DeliveryVariant;
  greyColor: string;
  formats: DeliveryFormats;
  sizes: number[];
  primaryName: string;
}

/** Extra compositions supplied as approved SVG artwork, as persisted. */
export interface UploadedComposition {
  name: string;
  variants: Partial<Record<DeliveryVariant, string>>;
}

export interface PreflightIssue {
  code: string;
  message: string;
}

export interface PreflightResult {
  problems: PreflightIssue[];
  warnings: PreflightIssue[];
  /** Artwork variations available across every composition. */
  assetCount: number;
  /** Transparent PNG files the current settings would generate. */
  estimatedPngs: number;
}
