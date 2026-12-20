import type { Arrangement } from '../engine/types';
import { segmentsPath } from '../engine/region';
import { ARTBOARD } from '../grids/grids';
import { type CellStyle, type LogoDocument } from '../model/document';
import { APP_NAME, VERSION_LABEL } from '../app/version';
import { type ExportOptions, GRID_COLOR, chainPath, collectExport } from './geometry';

/**
 * Serialises the logo as genuine vector geometry: one compound path per fill
 * colour, cell outlines grouped by stroke, and one path per custom shape, so
 * the result opens cleanly in Figma, Illustrator or Inkscape.
 */
export function buildSvg(doc: LogoDocument, arr: Arrangement, styles: Map<number, CellStyle>, opts: ExportOptions): string {
  const x = collectExport(doc, arr, styles, { grid: opts.grid });
  let body = '';
  if (opts.background) body += `  <rect width="${ARTBOARD}" height="${ARTBOARD}" fill="${doc.background}"/>\n`;
  for (const g of x.fills) body += `  <path fill="${g.color}" fill-rule="evenodd" d="${g.loops.map((l) => segmentsPath(l)).join('')}"/>\n`;
  for (const g of x.strokes) body += `  <path fill="none" stroke="${g.color}" stroke-width="${fmt(g.width)}" d="${g.loops.map((l) => segmentsPath(l)).join('')}"/>\n`;
  if (x.grid.length) {
    body += `  <g clip-path="url(#artboard)" fill="none" stroke="${GRID_COLOR}" stroke-width="1">\n    <path d="${chainPath(x.grid)}"/>\n  </g>\n`;
  }
  for (const g of x.shapes) {
    const d = chainPath(g.segs);
    const s = g.segs[0];
    const e = g.segs[g.segs.length - 1];
    const closed = Math.abs(s.p.x - e.q.x) < 1e-9 && Math.abs(s.p.y - e.q.y) < 1e-9;
    body += `  <path fill="none" stroke="${g.color}" stroke-width="${fmt(g.width)}" stroke-linecap="round" stroke-linejoin="round" d="${d}${closed ? 'Z' : ''}"/>\n`;
  }
  const defs = x.grid.length ? `  <defs><clipPath id="artboard"><rect width="${ARTBOARD}" height="${ARTBOARD}"/></clipPath></defs>\n` : '';
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${ARTBOARD}" height="${ARTBOARD}" viewBox="0 0 ${ARTBOARD} ${ARTBOARD}">`,
    `  <title>${escapeXml(doc.name)}</title>`,
    `  <desc>Created with ${APP_NAME} ${VERSION_LABEL}</desc>`,
    defs + body,
    `</svg>`,
    '',
  ]
    .filter((s) => s.length > 0)
    .join('\n');
}

const fmt = (v: number): string => String(Math.round(v * 1000) / 1000);

export const escapeXml = (s: string): string => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
