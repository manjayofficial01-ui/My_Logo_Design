import type { Pt } from '../engine/math';
import { type Cubic, arcToCubics } from '../engine/bezier';
import { type Circle, arcCircle } from '../engine/stroke';
import { BEZIER, LINE } from '../engine/types';
import type { Seg } from '../engine/region';

/**
 * Walks a chain of segments and reports drawing commands. Arcs go to
 * `sink.arc` when the format has native arcs, otherwise they are converted
 * to cubic Béziers.
 */
export interface PathSink {
  move(p: Pt): void;
  line(p: Pt): void;
  cubic(c: Cubic): void;
  arc?(c: Circle): void;
}

export function walkSegments(segs: Seg[], sink: PathSink): void {
  if (!segs.length) return;
  sink.move(segs[0].p);
  let at = segs[0].p;
  for (const s of segs) {
    if (s.p.x !== at.x || s.p.y !== at.y) sink.move(s.p);
    if (s.kind === LINE) sink.line(s.q);
    else if (s.kind === BEZIER) sink.cubic({ p: s.p, c1: s.c1!, c2: s.c2!, q: s.q });
    else {
      const circ = arcCircle(s.p, s.q, s.sweep);
      if (sink.arc) sink.arc(circ);
      else for (const c of arcToCubics(circ)) sink.cubic(c);
    }
    at = s.q;
  }
}
