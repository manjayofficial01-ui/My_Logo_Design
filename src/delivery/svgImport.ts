import { svgDataUrl } from './artwork';

/**
 * Restricted static SVG importer for extra compositions (for example a logo
 * mark exported from another tool). Only outlined vector artwork is accepted:
 * scripts, event handlers, CSS, live text, embedded images, external
 * resources and animation are rejected outright, so an uploaded file can
 * never run code or fetch anything inside the delivery document.
 */

export const MAX_SVG_CHARS = 3_000_000;
export const MAX_SVG_ELEMENTS = 15000;

const SVG_NS = 'http://www.w3.org/2000/svg';

const ALLOWED_TAGS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'polygon',
  'polyline',
  'line',
  'defs',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'title',
  'desc',
]);

const ALLOWED_ATTRS = new Set([
  'xmlns',
  'viewBox',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'fx',
  'fy',
  'fr',
  'd',
  'points',
  'fill',
  'stroke',
  'stroke-width',
  'fill-rule',
  'clip-rule',
  'stroke-linejoin',
  'stroke-linecap',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'transform',
  'id',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'clip-path',
  'clipPathUnits',
  'preserveAspectRatio',
  'vector-effect',
  'color',
]);

const DANGEROUS_XML = /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i;
const DANGEROUS_VALUE = /[\\@{}]|\/\*|javascript:|data:|https?:/i;
const LOCAL_URL = /^url\(\s*#[A-Za-z_][\w.-]*\s*\)$/i;

/** Cheap string-level checks that run before the XML parser sees the file. */
export function assertSvgSource(raw: unknown): asserts raw is string {
  if (typeof raw !== 'string' || raw.length === 0) throw new Error('The SVG file is empty.');
  if (raw.length > MAX_SVG_CHARS) throw new Error('SVG must be smaller than 3 MB.');
  if (DANGEROUS_XML.test(raw)) throw new Error('Unsupported XML declaration. Export a plain static SVG.');
}

export interface ImportedSvg {
  svg: string;
  ratio: number;
  dataUrl: string;
}

/** Validates and normalises an uploaded SVG string. Browser only (uses DOMParser). */
export function importSvg(raw: string): ImportedSvg {
  assertSvgSource(raw);

  const doc = new DOMParser().parseFromString(raw, 'image/svg+xml');
  const root = doc.documentElement;

  if (doc.querySelector('parsererror') || root.localName !== 'svg' || root.namespaceURI !== SVG_NS) {
    throw new Error('Invalid SVG document or missing SVG namespace.');
  }

  const elements = Array.from(doc.getElementsByTagName('*'));
  if (elements.length > MAX_SVG_ELEMENTS) throw new Error('SVG is too complex for browser export.');

  for (const el of elements) {
    if (el.namespaceURI !== SVG_NS || !ALLOWED_TAGS.has(el.localName)) {
      throw new Error(`Unsupported SVG element: ${el.localName}. Outline text and simplify the artwork.`);
    }
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name;
      const value = attr.value.trim();
      if (!ALLOWED_ATTRS.has(name)) {
        throw new Error(`Unsupported SVG attribute: ${name}. Export as simplified SVG paths.`);
      }
      if (name === 'xmlns') {
        if (value !== SVG_NS) throw new Error('Unsupported SVG namespace.');
        continue;
      }
      if (DANGEROUS_VALUE.test(value)) throw new Error('Unsupported SVG resource reference.');
      if (/url\s*\(/i.test(value) && !LOCAL_URL.test(value)) {
        throw new Error('Only local SVG paint references are permitted.');
      }
    }
  }

  let vb = root.getAttribute('viewBox');
  if (!vb) {
    const w = root.getAttribute('width') || '';
    const h = root.getAttribute('height') || '';
    if (!/^\d+(\.\d+)?(px)?$/.test(w) || !/^\d+(\.\d+)?(px)?$/.test(h)) {
      throw new Error('SVG requires a valid viewBox.');
    }
    vb = `0 0 ${parseFloat(w)} ${parseFloat(h)}`;
    root.setAttribute('viewBox', vb);
  }

  const box = vb.trim().split(/[\s,]+/).map(Number);
  if (box.length !== 4 || box.some((n) => !Number.isFinite(n)) || box[2] <= 0 || box[3] <= 0) {
    throw new Error('Invalid SVG viewBox.');
  }

  const ratio = box[2] / box[3];
  if (ratio < 0.01 || ratio > 100) throw new Error('Extreme artwork aspect ratio.');

  // Consistent intrinsic dimensions for browser rasterisation.
  root.setAttribute('width', String(ratio >= 1 ? 2048 : 2048 * ratio));
  root.setAttribute('height', String(ratio >= 1 ? 2048 / ratio : 2048));

  const svg = new XMLSerializer().serializeToString(root);
  return { svg, ratio, dataUrl: svgDataUrl(svg) };
}

/** Resolves once the browser can actually render the SVG as an image. */
export function verifySvgRenders(dataUrl: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('The SVG could not be rendered.'));
    img.src = dataUrl;
  });
}
