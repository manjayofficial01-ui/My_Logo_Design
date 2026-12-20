import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildSvg } from '../src/export/svg';
import { buildDocArrangement, slugify, stylesFromDoc } from '../src/model/document';
import { STARTERS, buildStarterDocument } from '../src/model/starters';

const root = dirname(fileURLToPath(import.meta.url)) + '/..';

describe('starters', () => {
  for (const s of STARTERS) {
    it(`${s.name} is a real, editable document that exports cleanly`, () => {
      const doc = buildStarterDocument(s);
      expect(doc.layers.length).toBeGreaterThan(0);
      expect(Object.keys(doc.fills).length).toBeGreaterThan(0);

      // Keys must resolve back onto a fresh arrangement (they are what gets persisted).
      const arr = buildDocArrangement(doc);
      const styles = stylesFromDoc(doc, arr);
      expect(styles.size).toBe(Object.keys(doc.fills).length);

      const svg = buildSvg(doc, arr, styles, { background: true, grid: false });
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).toContain('viewBox="0 0 1000 1000"');
      const colours = new Set([...styles.values()].map((x) => x.fill));
      expect(svg.match(/<path /g)?.length ?? 0).toBe(colours.size + doc.shapes.length);
      for (const m of svg.matchAll(/ d="([^"]*)"/g)) expect(m[1].startsWith('M')).toBe(true);

      if (process.env.WRITE_SAMPLES === '1') {
        mkdirSync(join(root, 'samples'), { recursive: true });
        writeFileSync(join(root, 'samples', `${slugify(s.name)}.svg`), svg);
      }
    });
  }

  it('starter ids and names are unique', () => {
    expect(new Set(STARTERS.map((s) => s.id)).size).toBe(STARTERS.length);
    expect(new Set(STARTERS.map((s) => s.name)).size).toBe(STARTERS.length);
  });
});
