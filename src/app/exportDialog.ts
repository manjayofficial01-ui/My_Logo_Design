import { slugify } from '../model/document';
import { buildSvg, buildVector, downloadBlob, type ExportFormat, FORMAT_INFO, rasterizePng } from './exportSvg';
import { icon } from './icons';
import type { EditorStore } from './store';
import { toast } from './ui';

interface ExportState {
  format: ExportFormat;
  size: number;
  transparent: boolean;
  grid: boolean;
}

const $ = <T extends Element = HTMLElement>(sel: string): T => {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el as T;
};

/** Export dialog with live preview: SVG / AI / PDF / EPS / DXF vectors, or PNG raster. */
export function createExportDialog(store: EditorStore): { open: () => void } {
  const dlg = $<HTMLDialogElement>('#export-dialog');
  const preview = $('#export-preview');
  const formatSeg = $('#export-format');
  const sizeSeg = $('#export-size');
  const sizeField = $('#export-size-field');
  const transparent = $<HTMLInputElement>('#export-transparent');
  const gridWrap = $('#export-grid-wrap');
  const grid = $<HTMLInputElement>('#export-grid');
  const download = $<HTMLButtonElement>('#export-download');
  const hint = $('#export-hint');
  const state: ExportState = { format: 'svg', size: 1024, transparent: false, grid: false };

  const isVector = (): boolean => state.format !== 'png';
  const svgString = (): string => buildSvg(store.doc, store.arr, store.styles, { background: !state.transparent, grid: state.grid && isVector() });

  const refresh = (): void => {
    formatSeg.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('active', b.dataset.format === state.format));
    sizeSeg.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.size) === state.size);
      b.disabled = isVector();
    });
    sizeField.classList.toggle('disabled', isVector());
    gridWrap.classList.toggle('disabled', !isVector());
    grid.disabled = !isVector();
    preview.classList.toggle('transparent', state.transparent);
    preview.innerHTML = svgString();
    download.innerHTML = `${icon('download')}Download .${FORMAT_INFO[state.format].ext}`;
    hint.textContent =
      state.format === 'png'
        ? `${state.size} × ${state.size} px${state.transparent ? ' · transparent background' : ''}`
        : `${FORMAT_INFO[state.format].hint}${state.transparent ? ' · transparent' : ''}${state.grid ? ' · with grid' : ''}`;
  };

  formatSeg.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-format]');
    if (!b?.dataset.format) return;
    state.format = b.dataset.format as ExportFormat;
    refresh();
  });
  sizeSeg.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-size]');
    if (!b?.dataset.size || (b as HTMLButtonElement).disabled) return;
    state.size = Number(b.dataset.size);
    refresh();
  });
  transparent.addEventListener('change', () => {
    state.transparent = transparent.checked;
    refresh();
  });
  grid.addEventListener('change', () => {
    state.grid = grid.checked;
    refresh();
  });

  download.addEventListener('click', async () => {
    const name = slugify(store.doc.name);
    const info = FORMAT_INFO[state.format];
    try {
      if (state.format === 'png') {
        download.setAttribute('aria-busy', 'true');
        const blob = await rasterizePng(svgString(), state.size, state.transparent ? null : store.doc.background);
        downloadBlob(blob, `${name}.png`);
        toast(`Exported ${name}.png (${state.size} px)`);
      } else {
        const text = buildVector(state.format, store.doc, store.arr, store.styles, { background: !state.transparent, grid: state.grid });
        downloadBlob(new Blob([text], { type: info.mime }), `${name}.${info.ext}`);
        toast(`Exported ${name}.${info.ext}`);
      }
      dlg.close();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      download.removeAttribute('aria-busy');
    }
  });

  // Clicking the backdrop closes the dialog.
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });

  return { open: () => { refresh(); dlg.showModal(); } };
}
