import type { Pt } from '../engine/math';
import type { Cubic } from '../engine/bezier';
import { ARTBOARD } from '../grids/grids';
import { type ExportPaths } from './geometry';
import { type PathSink, walkSegments } from './walk';
import { hexToRgb } from './pdf';

/**
 * Encapsulated PostScript (Level 2). PostScript's origin is bottom-left, so
 * coordinates are flipped explicitly; every format shares the same geometry.
 */

const n3 = (v: number): string => String(Math.round(v * 1000) / 1000);

export function buildEps(x: ExportPaths, opts: { background: string | null; title: string; creator: string }): string {
  const ops: string[] = [];
  const Y = (y: number) => ARTBOARD - y;
  const P = (p: Pt) => `${n3(p.x)} ${n3(Y(p.y))}`;
  const sink: PathSink = {
    move: (p) => ops.push(`${P(p)} moveto`),
    line: (p) => ops.push(`${P(p)} lineto`),
    cubic: (c: Cubic) => ops.push(`${P(c.c1)} ${P(c.c2)} ${P(c.q)} curveto`),
  };
  const rgb = (hex: string): string => hexToRgb(hex).map(n3).join(' ') + ' setrgbcolor';
  if (opts.background) ops.push('gsave', rgb(opts.background), `0 0 ${ARTBOARD} ${ARTBOARD} rectfill`, 'grestore');
  for (const f of x.fills) {
    ops.push('newpath');
    for (const loop of f.loops) {
      walkSegments(loop, sink);
      ops.push('closepath');
    }
    ops.push(rgb(f.color), 'eofill');
  }
  const stroke = (color: string, width: number, draw: () => void, round: boolean): void => {
    ops.push('gsave', rgb(color), `${n3(width)} setlinewidth`, round ? '1 setlinejoin 1 setlinecap' : '0 setlinejoin 0 setlinecap', 'newpath');
    draw();
    ops.push('stroke', 'grestore');
  };
  for (const g of x.strokes) {
    stroke(g.color, g.width, () => {
      for (const loop of g.loops) {
        walkSegments(loop, sink);
        ops.push('closepath');
      }
    }, false);
  }
  if (x.grid.length) stroke('#9ca3af', 1, () => walkSegments(x.grid, sink), false);
  for (const g of x.shapes) stroke(g.color, g.width, () => walkSegments(g.segs, sink), true);

  const header = [
    '%!PS-Adobe-3.0 EPSF-3.0',
    `%%Creator: ${clean(opts.creator)}`,
    `%%Title: ${clean(opts.title)}`,
    `%%BoundingBox: 0 0 ${ARTBOARD} ${ARTBOARD}`,
    `%%HiResBoundingBox: 0 0 ${ARTBOARD}.0 ${ARTBOARD}.0`,
    '%%DocumentData: Clean7Bit',
    '%%LanguageLevel: 2',
    '%%Pages: 1',
    '%%EndComments',
    '%%Page: 1 1',
    'gsave',
    `0 0 ${ARTBOARD} ${ARTBOARD} rectclip`,
  ];
  return [...header, ...ops, 'grestore', 'showpage', '%%Trailer', '%%EOF', ''].join('\n');
}

const clean = (s: string): string => s.replace(/[^\x20-\x7e]/g, '').slice(0, 120);
