import type { Pt } from '../engine/math';
import type { Cubic } from '../engine/bezier';
import { ARTBOARD } from '../grids/grids';
import { type ExportPaths } from './geometry';
import { type PathSink, walkSegments } from './walk';

/**
 * PDF 1.4 writer for the logo (no compression, no dependencies). The same
 * document is written for `.ai`: Illustrator's native format *is* PDF with
 * private data appended, and a plain PDF saved as .ai opens directly in
 * Illustrator, keeping every path editable.
 */

const n3 = (v: number): string => String(Math.round(v * 1000) / 1000);

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
}

/** ASCII-only PDF text string. */
const pdfText = (s: string): string => s.replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1');

export function buildPdfContent(x: ExportPaths, background: string | null): string {
  const ops: string[] = [];
  const Y = (y: number) => ARTBOARD - y;
  const sink = newSink(ops, Y);
  if (background) {
    const [r, g, b] = hexToRgb(background);
    ops.push(`${n3(r)} ${n3(g)} ${n3(b)} rg`, `0 0 ${ARTBOARD} ${ARTBOARD} re f`);
  }
  for (const f of x.fills) {
    const [r, g, b] = hexToRgb(f.color);
    ops.push(`${n3(r)} ${n3(g)} ${n3(b)} rg`);
    for (const loop of f.loops) {
      walkSegments(loop, sink);
      ops.push('h');
    }
    ops.push('f*');
  }
  const stroke = (color: string, width: number, draw: () => void, round: boolean): void => {
    const [r, g, b] = hexToRgb(color);
    ops.push(`${n3(r)} ${n3(g)} ${n3(b)} RG`, `${n3(width)} w`, round ? '1 J 1 j' : '0 J 0 j');
    draw();
    ops.push('S');
  };
  for (const g of x.strokes) stroke(g.color, g.width, () => {
    for (const loop of g.loops) {
      walkSegments(loop, sink);
      ops.push('h');
    }
  }, false);
  if (x.grid.length) stroke('#9ca3af', 1, () => walkSegments(x.grid, sink), false);
  for (const g of x.shapes) stroke(g.color, g.width, () => walkSegments(g.segs, sink), true);
  return ops.join('\n');
}

function newSink(ops: string[], Y: (y: number) => number): PathSink {
  const P = (p: Pt) => `${n3(p.x)} ${n3(Y(p.y))}`;
  return {
    move: (p) => ops.push(`${P(p)} m`),
    line: (p) => ops.push(`${P(p)} l`),
    cubic: (c: Cubic) => ops.push(`${P(c.c1)} ${P(c.c2)} ${P(c.q)} c`),
  };
}

/** Assembles a one-page PDF with a correct cross-reference table. */
export function buildPdf(x: ExportPaths, opts: { background: string | null; title: string; creator: string; note?: string }): string {
  const stream = buildPdfContent(x, opts.background);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ARTBOARD} ${ARTBOARD}] /Resources << /ProcSet [/PDF] >> /Contents 4 0 R >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    `<< /Title (${pdfText(opts.title)}) /Creator (${pdfText(opts.creator)}) /Producer (${pdfText(opts.creator)}) >>`,
  ];
  let out = `%PDF-1.4\n`;
  if (opts.note) out += `% ${opts.note.replace(/[\r\n]/g, ' ')}\n`;
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

/**
 * `.ai` file: the PDF above under Illustrator's extension. Illustrator's
 * native format is PDF with private data appended, and it opens a plain PDF
 * saved as .ai with every path still editable.
 */
export function buildAi(x: ExportPaths, opts: { background: string | null; title: string; creator: string }): string {
  return buildPdf(x, { ...opts, note: `${opts.creator} - PDF-compatible Adobe Illustrator document` });
}
