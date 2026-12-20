import type { Pt, Rect } from './math';

export const LINE = 0;
export const ARC = 1;
export const BEZIER = 2;
export type SegKind = typeof LINE | typeof ARC | typeof BEZIER;

/**
 * An undirected edge between two vertices; `sweep` describes traversal from u
 * to v. For Béziers, `c1` and `c2` are absolute control points running u → v.
 */
export interface Edge {
  u: number;
  v: number;
  kind: SegKind;
  sweep: number;
  c1: Pt | null;
  c2: Pt | null;
}

/** A bounded region of the artboard, bounded by a closed loop of half-edges. */
export interface Face {
  id: number;
  /** Stable identity derived from the boundary geometry (survives rebuilds). */
  key: string;
  loop: number[];
  /** Faces from disconnected components nested directly inside this one. */
  holes: number[];
  /** Compound SVG path (outer loop + holes), suitable for fill-rule="evenodd". */
  path: string;
  bbox: Rect;
  /** A point guaranteed to lie inside the face's actual region. */
  seed: Pt;
  area: number;
}

/**
 * Planar arrangement of strokes: a DCEL over deduplicated edges plus the
 * bounded faces it induces. Half-edges come in twin pairs (h, h ^ 1).
 */
export interface Arrangement {
  verts: Pt[];
  edges: Edge[];
  faces: Face[];
  heFrom: Int32Array;
  heTo: Int32Array;
  heKind: Uint8Array;
  heSweep: Float64Array;
  /** Bézier control points per half-edge: (x, y) of c1 then c2 at indices 2h, 2h+1. */
  heC1: Float64Array;
  heC2: Float64Array;
  /** Kept face id for each half-edge, or -1 (exterior, sliver, out of bounds). */
  faceOf: Int32Array;
  /** Per vertex: outgoing half-edges sorted counter-clockwise. */
  out: Int32Array[];
  outPos: Int32Array;
  /** Path data of every construction edge (for the grid overlay and export). */
  gridPath: string;
}
