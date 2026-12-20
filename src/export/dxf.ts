import { cubicFlatten } from '../engine/bezier';
import { type Circle } from '../engine/stroke';
import { ARTBOARD } from '../grids/grids';
import { type Seg } from '../engine/region';
import { type ExportPaths } from './geometry';
import { walkSegments } from './walk';
import { hexToRgb } from './pdf';

/**
 * DXF R12 (AutoCAD 12 exchange format), which Illustrator, Inkscape and every
 * CAD package import. Lines and circular arcs stay native; Béziers become
 * fine polylines. R12 has no fills or true colour, so the logo is written as
 * outlines on one layer per colour (AutoCAD Colour Index).
 */

const n6 = (v: number): string => String(Math.round(v * 1e6) / 1e6);
const Y = (y: number): number => ARTBOARD - y;
const deg = (a: number): number => (((a * 180) / Math.PI) % 360 + 360) % 360;

const PALETTE: Array<[number, number, number]> = Array.from({ length: 256 }, (_, i) => aciRgb(i));

/** The standard AutoCAD Colour Index palette. */
function aciRgb(aci: number): [number, number, number] {
  const basic: Array<[number, number, number]> = [
    [255, 0, 0],
    [255, 255, 0],
    [0, 255, 0],
    [0, 255, 255],
    [0, 0, 255],
    [255, 0, 255],
  ];
  if (aci >= 1 && aci <= 6) return basic[aci - 1];
  if (aci === 7) return [255, 255, 255];
  if (aci === 8) return [128, 128, 128];
  if (aci === 9) return [192, 192, 192];
  if (aci >= 250) {
    const greys: Array<[number, number, number]> = [[51, 51, 51], [91, 91, 91], [132, 132, 132], [173, 173, 173], [214, 214, 214], [255, 255, 255]];
    return greys[aci - 250];
  }
  const v = aci - 10;
  const hue = Math.floor(v / 10) * 15;
  const level = v % 10;
  const value = [255, 189, 129, 104, 79][Math.floor(level / 2)];
  const h = hue / 60;
  const k = Math.floor(h);
  const f = h - k;
  const at = (i: number): number => (i === k % 3 ? 1 : i === (k + 2) % 3 ? 0 : f);
  const chan = [0, 1, 2].map((i) => Math.round((level % 2 === 1 ? Math.max(at(i), 2 / 3) : at(i)) * value));
  return [chan[0], chan[1], chan[2]] as [number, number, number];
}

export function nearestAci(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => Math.round(v * 255));
  let best = 7;
  let bestD = Infinity;
  for (let i = 1; i <= 255; i++) {
    const p = PALETTE[i];
    const d = (p[0] - r) ** 2 + (p[1] - g) ** 2 + (p[2] - b) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export function buildDxf(x: ExportPaths, opts: { title: string; creator: string }): string {
  const layers = new Map<string, number>();
  const layerOf = (hex: string): string => {
    const key = hex.toLowerCase();
    if (!layers.has(key)) layers.set(key, nearestAci(key));
    return `C_${key.slice(1).toUpperCase()}`;
  };
  const out: string[] = [];
  const pair = (code: number, value: string | number): void => {
    out.push(String(code), String(value));
  };

  const emit = (color: string, segs: Seg[]): void => {
    if (!segs.length) return;
    const layer = layerOf(color);
    let prev = segs[0].p;
    walkSegments(segs, {
      move: (p) => {
        prev = p;
      },
      line: (p) => {
        pair(0, 'LINE');
        pair(8, layer);
        pair(10, n6(prev.x));
        pair(20, n6(Y(prev.y)));
        pair(30, 0);
        pair(11, n6(p.x));
        pair(21, n6(Y(p.y)));
        pair(31, 0);
        prev = p;
      },
      cubic: (c) => {
        const pts = cubicFlatten(c, 12);
        pair(0, 'POLYLINE');
        pair(8, layer);
        pair(66, 1);
        pair(70, 0);
        for (const p of pts) {
          pair(0, 'VERTEX');
          pair(8, layer);
          pair(10, n6(p.x));
          pair(20, n6(Y(p.y)));
          pair(30, 0);
        }
        pair(0, 'SEQEND');
        pair(8, layer);
        prev = c.q;
      },
      arc: (c: Circle) => {
        // Mirroring y reverses every arc's direction, so all DXF arcs come out counter-clockwise.
        const start = c.sweep > 0 ? -(c.a0 + c.sweep) : -c.a0;
        pair(0, 'ARC');
        pair(8, layer);
        pair(10, n6(c.c.x));
        pair(20, n6(Y(c.c.y)));
        pair(30, 0);
        pair(40, n6(c.r));
        pair(50, n6(deg(start)));
        pair(51, n6(deg(start + Math.abs(c.sweep))));
        prev = { x: c.c.x + c.r * Math.cos(c.a0 + c.sweep), y: c.c.y + c.r * Math.sin(c.a0 + c.sweep) };
      },
    });
  };

  for (const f of x.fills) for (const loop of f.loops) emit(f.color, loop);
  for (const g of x.strokes) for (const loop of g.loops) emit(g.color, loop);
  if (x.grid.length) emit('#9ca3af', x.grid);
  for (const g of x.shapes) emit(g.color, g.segs);

  const table: string[] = [];
  for (const [key, aci] of layers) table.push('0', 'LAYER', '2', `C_${key.slice(1).toUpperCase()}`, '70', '0', '62', String(aci), '6', 'CONTINUOUS');

  const title = opts.title.replace(/[^\x20-\x7e]/g, '').slice(0, 200);
  return [
    '999',
    `${title} - ${opts.creator}`,
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$ACADVER',
    '1',
    'AC1009',
    '9',
    '$INSUNITS',
    '70',
    '4',
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'TABLES',
    '0',
    'TABLE',
    '2',
    'LAYER',
    '70',
    String(layers.size),
    ...table,
    '0',
    'ENDTAB',
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'BLOCKS',
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
    ...out,
    '0',
    'ENDSEC',
    '0',
    'EOF',
    '',
  ].join('\n');
}
