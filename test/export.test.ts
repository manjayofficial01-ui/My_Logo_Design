import { describe, expect, it } from 'vitest';
import { ARTBOARD } from '../src/grids/grids';
import { BOUNDS, INK, buildDocArrangement, defaultDocument, internStyle, stylesFromDoc } from '../src/model/document';
import { createEllipse, createLine, createPath, createPolygon, createRect } from '../src/model/shapes';
import { buildAi, buildPdf } from '../src/export/pdf';
import { buildDxf, nearestAci } from '../src/export/dxf';
import { buildEps } from '../src/export/eps';
import { chainPath, clipSegsToRect, collectExport } from '../src/export/geometry';
import { buildSvg } from '../src/export/svg';

function sampleDoc() {
  const doc = defaultDocument();
  doc.name = 'Export sample';
  doc.shapes = [
    createRect(250, 250, 500, 500),
    createEllipse(500, 500, 150, 150),
    createEllipse(500, 500, 60, 30, { color: '#EF4444', width: 4 }),
    createPolygon(500, 820, 80, 6),
    createLine({ x: 100, y: 100 }, { x: 900, y: 900 }, { color: '#0EA5E9', width: 6 }),
    createPath(
      [
        { p: { x: 200, y: 700 }, hIn: null, hOut: { x: 350, y: 550 } },
        { p: { x: 500, y: 800 }, hIn: { x: 350, y: 750 }, hOut: null },
      ],
      false,
      { color: '#10B981', width: 5 },
    ),
    createPath(
      [
        { p: { x: 700, y: 200 }, hIn: null, hOut: { x: 800, y: 200 } },
        { p: { x: 850, y: 300 }, hIn: { x: 850, y: 220 }, hOut: null },
        { p: { x: 700, y: 320 }, hIn: null, hOut: null },
      ],
      true,
      { color: '#8B5CF6', width: 3 },
    ),
  ];
  const arr = buildDocArrangement(doc);
  // Paint a 2x2 block
  // A 2x2 block of filled cells, one outlined-only cell, one with both.
  let filled = 0;
  for (const f of arr.faces) {
    const c = { x: f.bbox.x + f.bbox.w / 2, y: f.bbox.y + f.bbox.h / 2 };
    if (c.x > 100 && c.x < 300 && c.y > 100 && c.y < 300) doc.fills[f.key] = internStyle(INK, null);
    else if (Math.abs(c.x - 500) < 60 && Math.abs(c.y - 500) < 60 && f.area < 9000) doc.fills[f.key] = internStyle('#F59E0B', null);
    else if (Math.abs(c.x - 800) < 60 && Math.abs(c.y - 200) < 60 && f.area < 9000) doc.fills[f.key] = internStyle(null, '#EF4444', 4);
    else if (Math.abs(c.x - 200) < 60 && Math.abs(c.y - 800) < 60 && f.area < 9000) doc.fills[f.key] = internStyle('#FFFFFF', '#171717', 3);
    else continue;
    doc.seeds[f.key] = f.seed;
    filled++;
  }
  expect(filled).toBeGreaterThan(4);
  const arr2 = buildDocArrangement(doc);
  return { doc, arr: arr2, styles: stylesFromDoc(doc, arr2) };
}

describe('export geometry', () => {
  it('separates fills, cell outlines and shapes', () => {
    const { doc, arr, styles } = sampleDoc();
    const x = collectExport(doc, arr, styles, { grid: false });
    expect(x.fills.map((f) => f.color).sort()).toEqual(['#171717', '#f59e0b', '#ffffff']);
    expect(x.strokes).toHaveLength(2);
    expect(x.strokes.map((s) => s.color).sort()).toEqual(['#171717', '#ef4444']);
    // Shapes carry their own outline (default: ink, width 2).
    expect(x.shapes).toHaveLength(7);
    expect(x.grid).toHaveLength(0);
    const withGrid = collectExport(doc, arr, styles, { grid: true });
    expect(withGrid.grid.length).toBeGreaterThan(20);
    for (const s of withGrid.grid) {
      for (const p of [s.p, s.q]) {
        expect(p.x).toBeGreaterThanOrEqual(-1e-6);
        expect(p.x).toBeLessThanOrEqual(ARTBOARD + 1e-6);
        expect(p.y).toBeGreaterThanOrEqual(-1e-6);
        expect(p.y).toBeLessThanOrEqual(ARTBOARD + 1e-6);
      }
    }
  });

  it('clips lines and curves to a rectangle', () => {
    const segs = [
      { kind: 0 as const, p: { x: -500, y: 300 }, q: { x: 1500, y: 300 }, sweep: 0, c1: null, c2: null },
      { kind: 2 as const, p: { x: -100, y: 0 }, c1: { x: 300, y: 0 }, c2: { x: 700, y: 0 }, q: { x: 1100, y: 0 }, sweep: 0 },
    ];
    const out = clipSegsToRect(segs, BOUNDS);
    expect(out.length).toBeGreaterThan(0);
    expect(out.some((s) => s.kind === 0)).toBe(true);
    expect(out.some((s) => s.kind === 2)).toBe(true);
    for (const s of out) for (const p of [s.p, s.q]) expect(p.x >= -1e-6 && p.x <= 1000 + 1e-6 && p.y >= -1e-6 && p.y <= 1000 + 1e-6).toBe(true);
  });
});

describe('SVG writer', () => {
  it('writes fills, cell strokes and shapes with true curves', () => {
    const { doc, arr, styles } = sampleDoc();
    const svg = buildSvg(doc, arr, styles, { background: true, grid: false });
    expect(svg).toContain('<desc>Created with My Logo Design v');
    expect(svg).toContain('fill-rule="evenodd"');
    expect(svg).toMatch(/<path fill="none" stroke="#ef4444" stroke-width="4"/);
    expect(svg).toContain('C'); // cubic Béziers from the pen path and the ellipse
    expect(svg).toContain('A150 150'); // the circle stays a true arc
    expect(svg).toContain('stroke-linejoin="round" d="M100 100L900 900"/>');
    expect(svg.match(/<rect width="1000"/)).not.toBeNull();
  });
});

describe('PDF / AI writers', () => {
  const { doc, arr, styles } = sampleDoc();
  const x = collectExport(doc, arr, styles, { grid: true });
  const pdf = buildPdf(x, { background: '#ffffff', title: doc.name, creator: 'My Logo Design test' });

  it('produces a structurally valid PDF with correct offsets', () => {
    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    const xrefAt = Number(/startxref\n(\d+)\n/.exec(pdf)![1]);
    expect(pdf.slice(xrefAt, xrefAt + 4)).toBe('xref');
    const table = pdf.slice(xrefAt).split('\n');
    const count = Number(table[1].split(' ')[1]);
    expect(count).toBe(6);
    for (let i = 1; i < count; i++) {
      const entry = table[2 + i];
      expect(entry).toMatch(/^\d{10} 00000 n $/);
      const offset = Number(entry.slice(0, 10));
      expect(pdf.slice(offset, offset + `${i} 0 obj`.length)).toBe(`${i} 0 obj`);
    }
    const len = Number(/\/Length (\d+)/.exec(pdf)![1]);
    const stream = pdf.slice(pdf.indexOf('stream\n') + 7, pdf.indexOf('\nendstream'));
    expect(stream.length).toBe(len);
    expect(stream).toMatch(/\nf\*\n/);
    expect(stream).toMatch(/\n[\d.]+ [\d.]+ [\d.]+ RG\n/);
    expect(stream).toMatch(/ c\n/);
    // y is flipped: the artboard background covers [0,0,1000,1000] either way.
    expect(stream).toContain('0 0 1000 1000 re f');
  });

  it('writes the same document as a PDF-compatible .ai file', () => {
    const ai = buildAi(x, { background: null, title: doc.name, creator: 'My Logo Design test' });
    expect(ai.startsWith('%PDF-1.4\n')).toBe(true);
    expect(ai).toContain('% My Logo Design test - PDF-compatible Adobe Illustrator document');
    expect(ai).toContain('/Creator (My Logo Design test)');
    expect(ai.includes(' re f\n')).toBe(false);
  });
});

describe('EPS writer', () => {
  it('is a self-contained EPSF document', () => {
    const { doc, arr, styles } = sampleDoc();
    const eps = buildEps(collectExport(doc, arr, styles, { grid: false }), { background: '#ffffff', title: doc.name, creator: 'My Logo Design' });
    expect(eps.startsWith('%!PS-Adobe-3.0 EPSF-3.0\n')).toBe(true);
    expect(eps).toContain('%%BoundingBox: 0 0 1000 1000');
    expect(eps).toContain('%%Title: Export sample');
    expect(eps).toMatch(/\neofill\n/);
    expect(eps).toMatch(/\d curveto\n/);
    expect(eps).toMatch(/\d setrgbcolor\n/);
    expect(eps.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(eps.match(/\nshowpage\n/)).not.toBeNull();
  });
});

describe('DXF writer', () => {
  it('is a balanced R12 DXF with native lines, arcs and polylines', () => {
    const { doc, arr, styles } = sampleDoc();
    const dxf = buildDxf(collectExport(doc, arr, styles, { grid: false }), { title: doc.name, creator: 'My Logo Design' });
    const lines = dxf.trimEnd().split('\n');
    expect(lines[0]).toBe('999');
    expect(lines[2]).toBe('0');
    expect(lines[3]).toBe('SECTION');
    expect(lines.at(-2)).toBe('0');
    expect(lines.at(-1)).toBe('EOF');
    // Group code / value pairs; every code line is numeric.
    for (let i = 0; i < lines.length - 1; i += 2) expect(lines[i]).toMatch(/^-?\d+$/);
    expect(dxf).toContain('\n1\nAC1009\n');
    for (const e of ['LINE', 'ARC', 'POLYLINE', 'VERTEX', 'SEQEND', 'LAYER', 'ENTITIES']) expect(dxf).toContain(`\n${e}\n`);
    expect(dxf).toContain('\n2\nC_171717\n');
  });

  it('maps colours to the nearest AutoCAD index', () => {
    expect(nearestAci('#ff0000')).toBe(1);
    expect(nearestAci('#ffff00')).toBe(2);
    expect(nearestAci('#ffffff')).toBe(7);
    expect(nearestAci('#171717')).toBe(250);
  });
});

describe('open paths', () => {
  it('does not close an open chain', () => {
    const d = chainPath([{ kind: 0, p: { x: 0, y: 0 }, q: { x: 10, y: 0 }, sweep: 0, c1: null, c2: null }]);
    expect(d).toBe('M0 0L10 0');
    expect(d.endsWith('Z')).toBe(false);
  });
});
