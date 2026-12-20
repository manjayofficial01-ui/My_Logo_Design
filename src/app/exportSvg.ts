import type { Arrangement } from '../engine/types';
import type { CellStyle, LogoDocument } from '../model/document';
import { APP_NAME, VERSION_LABEL } from './version';
import { buildAi, buildPdf } from '../export/pdf';
import { buildDxf } from '../export/dxf';
import { buildEps } from '../export/eps';
import { collectExport } from '../export/geometry';
import { buildSvg } from '../export/svg';

export { buildSvg } from '../export/svg';

export type ExportFormat = 'svg' | 'ai' | 'pdf' | 'eps' | 'dxf' | 'png';

export interface ExportOptions {
  /** Include the artboard background colour (otherwise transparent). */
  background: boolean;
  /** Include the construction grid as thin guide lines (vector formats only). */
  grid: boolean;
}

const INFO: Record<ExportFormat, { ext: string; mime: string; label: string; hint: string }> = {
  svg: { ext: 'svg', mime: 'image/svg+xml;charset=utf-8', label: 'SVG', hint: 'Vector · web standard · opens everywhere' },
  ai: { ext: 'ai', mime: 'application/pdf', label: 'AI', hint: 'Adobe Illustrator (PDF-compatible) · fully editable paths' },
  pdf: { ext: 'pdf', mime: 'application/pdf', label: 'PDF', hint: 'Vector PDF · print and proofs' },
  eps: { ext: 'eps', mime: 'application/postscript', label: 'EPS', hint: 'Encapsulated PostScript · legacy print workflows' },
  dxf: { ext: 'dxf', mime: 'application/dxf', label: 'DXF', hint: 'AutoCAD R12 · outlines only (no fills), for CAD' },
  png: { ext: 'png', mime: 'image/png', label: 'PNG', hint: 'Raster image · transparent or artboard background' },
};

export const FORMATS: ExportFormat[] = ['svg', 'ai', 'pdf', 'eps', 'dxf', 'png'];
export const FORMAT_INFO = INFO;

/** Serialises the logo in any of the vector formats (PNG is rasterised from the SVG). */
export function buildVector(format: Exclude<ExportFormat, 'png'>, doc: LogoDocument, arr: Arrangement, styles: Map<number, CellStyle>, opts: ExportOptions): string {
  if (format === 'svg') return buildSvg(doc, arr, styles, opts);
  const x = collectExport(doc, arr, styles, { grid: opts.grid });
  const meta = { title: doc.name, creator: `${APP_NAME} ${VERSION_LABEL}` };
  const background = opts.background ? doc.background : null;
  switch (format) {
    case 'ai':
      return buildAi(x, { ...meta, background });
    case 'pdf':
      return buildPdf(x, { ...meta, background });
    case 'eps':
      return buildEps(x, { ...meta, background });
    case 'dxf':
      return buildDxf(x, meta);
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Rasterises the SVG at a chosen pixel size (transparent unless a background is given). */
export async function rasterizePng(svg: string, size: number, background: string | null): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not render the logo for export.'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available.');
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, size, size);
    }
    ctx.drawImage(img, 0, 0, size, size);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed.'))), 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
