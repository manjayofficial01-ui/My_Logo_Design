import { downloadBlob } from '../app/exportSvg';
import { icon } from '../app/icons';
import type { EditorStore } from '../app/store';
import { confirmDialog } from '../app/ui';
import { APP_NAME, VERSION_LABEL } from '../app/version';
import { buildPrimaryArtwork, type PrimaryArtwork } from './artwork';
import { derivePalette } from './color';
import { formatBytes, loadDeliveryState, saveDeliveryState, slug, todayIso, type StoredDelivery } from './config';
import './delivery.css';
import { GUIDE_CSS, renderGuide, standaloneGuidelinesHtml } from './guidelines';
import { runPreflight } from './preflight';
import { rasterizeAsset } from './raster';
import { importSvg, verifySvgRenders } from './svgImport';
import {
  buildCssTokens,
  buildDesignTokensJson,
  buildFontInfo,
  buildManifest,
  buildPaletteJson,
  buildPrintNotes,
  buildReadme,
  buildRightsText,
} from './tokens';
import {
  DELIVERY_VARIANTS,
  type DeliveryComposition,
  type DeliveryConfig,
  type DeliveryVariant,
  type PreflightResult,
  type UploadedComposition,
  VARIANT_LABEL,
  type VariantAssets,
} from './types';
import { makeZip } from './zip';

const $ = <T extends Element = HTMLElement>(sel: string): T => {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el as T;
};

const escAttr = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const PDF_HINT_IDLE = 'No PDF attached. Use PDF / Print first, save the guide, then attach it here to include it in the ZIP.';

/** Injects the shared guidelines CSS once so the preview matches exported HTML and print. */
function ensureGuideStyle(): void {
  if (document.getElementById('dlv-guide-style')) return;
  const style = document.createElement('style');
  style.id = 'dlv-guide-style';
  style.textContent = GUIDE_CSS;
  document.head.appendChild(style);
}

export interface DeliveryPanel {
  open: () => void;
}

/**
 * Client delivery studio: turns the live logo into a complete hand-off package
 * (brand guidelines, tight SVG/PNG artwork, colour tokens, manifest) with
 * preflight checks and an approval gate.
 */
export function createDeliveryPanel(store: EditorStore): DeliveryPanel {
  ensureGuideStyle();

  const dlg = $<HTMLDialogElement>('#delivery-dialog');
  const side = $('#dlv-side');
  const compsEl = $('#dlv-compositions');
  const paletteEl = $('#dlv-palette-editor');
  const preflightEl = $('#dlv-preflight');
  const statusEl = $('#dlv-status');
  const noticeEl = $('#dlv-notice');
  const subtitleEl = $('#dlv-subtitle');
  const guideEl = $('#dlv-guide');
  const previewEl = $('#dlv-preview');
  const pageCountEl = $('#dlv-page-count');
  const approvedBox = $<HTMLInputElement>('#dlv-approved');
  const exportBtn = $<HTMLButtonElement>('#dlv-export');
  const saveHtmlBtn = $<HTMLButtonElement>('#dlv-save-html');
  const printBtn = $<HTMLButtonElement>('#dlv-print');
  const closeBtn = $<HTMLButtonElement>('#dlv-close');
  const addCompBtn = $<HTMLButtonElement>('#dlv-add-comp');
  const compFile = $<HTMLInputElement>('#dlv-comp-file');
  const pdfInput = $<HTMLInputElement>('#dlv-pdf');
  const pdfHint = $('#dlv-pdf-hint');
  const greyValue = $('#dlv-grey-value');
  const syncPaletteBtn = $<HTMLButtonElement>('#dlv-sync-palette');
  const printRoot = $('#print-root');
  const exportLabel = exportBtn.querySelector<HTMLElement>('.label');
  if (!exportLabel) throw new Error('Export button label is missing.');

  let initialized = false;
  let config: DeliveryConfig = loadDeliveryState(store.doc.name).config;
  let primary: DeliveryComposition = { id: 'primary', name: 'Primary', kind: 'primary', assets: {} };
  let primaryArt: PrimaryArtwork | null = null;
  let uploadedComps: DeliveryComposition[] = [];
  let compositions: DeliveryComposition[] = [primary];
  let attachedPdf: { name: string; bytes: Uint8Array } | null = null;
  let approved = false;
  let busy = false;
  let nextUploadId = 1;
  let refreshTimer: number | null = null;
  let persistTimer: number | null = null;
  let noticeTimer: number | null = null;

  // ---- persistence -----------------------------------------------------------

  const persistNow = (): void => {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    const uploads: UploadedComposition[] = uploadedComps.map((comp) => {
      const variants: UploadedComposition['variants'] = {};
      for (const v of DELIVERY_VARIANTS) {
        const a = comp.assets[v];
        if (a) variants[v] = a.svg;
      }
      return { name: comp.name, variants };
    });
    const stored: StoredDelivery = { config, uploads };
    saveDeliveryState(stored);
  };

  const persistSoon = (): void => {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = window.setTimeout(() => {
      persistTimer = null;
      persistNow();
    }, 350);
  };

  // ---- notices & status --------------------------------------------------------

  const notice = (message: string, kind: 'ok' | 'error' = 'ok'): void => {
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeEl.textContent = message;
    noticeEl.className = `dlv-notice ${kind}`;
    noticeEl.hidden = false;
    noticeTimer = window.setTimeout(() => {
      noticeEl.hidden = true;
    }, kind === 'error' ? 9000 : 5000);
  };

  // ---- artwork from the live canvas -------------------------------------------

  const syncFromCanvas = (): void => {
    if (config.brandAuto) {
      const docName = store.doc.name.trim();
      config.brand = docName && docName !== 'Untitled logo' ? docName.slice(0, 60) : '';
    }
    if (!config.date) config.date = todayIso();
    const name = config.primaryName || 'Primary';
    primaryArt = buildPrimaryArtwork(store.doc, store.arr, store.styles, name);
    const assets: VariantAssets = {};
    if (primaryArt) {
      for (const v of DELIVERY_VARIANTS) assets[v] = { ...primaryArt.variants[v], source: 'canvas' };
    }
    primary = { id: 'primary', name, kind: 'primary', assets };
    if (config.paletteAuto || config.palette.length !== 5) {
      config.palette = derivePalette(primaryArt?.weightedColors ?? []);
      config.paletteAuto = true;
    }
  };

  const importStoredUploads = async (uploads: UploadedComposition[]): Promise<void> => {
    uploadedComps = [];
    for (const up of uploads) {
      const comp: DeliveryComposition = { id: `u${nextUploadId++}`, name: up.name, kind: 'upload', assets: {} };
      for (const v of DELIVERY_VARIANTS) {
        const raw = up.variants[v];
        if (!raw) continue;
        try {
          const asset = importSvg(raw);
          await verifySvgRenders(asset.dataUrl);
          comp.assets[v] = { ...asset, source: 'upload' };
        } catch {
          /* artwork that no longer validates is skipped */
        }
      }
      if (Object.keys(comp.assets).length) uploadedComps.push(comp);
    }
  };

  // ---- rendering ---------------------------------------------------------------

  const thumbBg = (variant: DeliveryVariant): string => {
    const light = config.palette.find((p) => p.role === 'Light')?.hex ?? '#ffffff';
    const dark = config.palette.find((p) => p.role === 'Dark')?.hex ?? '#101828';
    return variant === 'white' || variant === 'reverse' ? dark : light;
  };

  const renderPreflight = (result: PreflightResult): void => {
    const list = (items: Array<{ message: string }>): string => `<ul>${items.map((i) => `<li>${escAttr(i.message)}</li>`).join('')}</ul>`;
    preflightEl.innerHTML = `
      <div class="dlv-counts"><strong>${result.assetCount}</strong> artwork variations<br><strong>${result.estimatedPngs}</strong> transparent PNG exports</div>
      ${result.problems.length ? `<div class="dlv-box err"><strong>Required corrections</strong>${list(result.problems)}</div>` : '<div class="dlv-box ok">Required fields are complete.</div>'}
      ${result.warnings.length ? `<div class="dlv-box warn"><strong>Review before delivery</strong>${list(result.warnings)}</div>` : ''}
    `;
  };

  const refreshNow = (): PreflightResult => {
    compositions = [primary, ...uploadedComps];
    const result = runPreflight({
      config,
      compositions,
      hasCanvasArtwork: Boolean(primaryArt),
      variantColors: primaryArt?.variantColors ?? {},
    });
    renderPreflight(result);
    const guide = renderGuide(config, compositions);
    guideEl.innerHTML = guide.html;
    pageCountEl.textContent = `${guide.pages} pages · A4`;
    subtitleEl.textContent = `${config.brand || 'Untitled brand'} · ${result.assetCount} artwork files · ${result.estimatedPngs} PNG exports`;
    return result;
  };

  const refreshSoon = (): void => {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
      refreshTimer = null;
      refreshNow();
    }, 90);
  };

  const renderPaletteEditor = (): void => {
    paletteEl.innerHTML = config.palette
      .map(
        (p, i) => `
        <div class="dlv-pal-row">
          <input type="color" class="dlv-color" data-pal-index="${i}" data-pal-key="hex" value="${p.hex}" aria-label="${escAttr(p.role)} colour">
          <div class="dlv-pal-fields">
            <span class="dlv-pal-role">${escAttr(p.role)}</span>
            <input class="dlv-input dlv-pal-name" data-pal-index="${i}" data-pal-key="name" maxlength="45" value="${escAttr(p.name)}" aria-label="${escAttr(p.role)} name">
            <span class="dlv-pal-hex" data-pal-hex="${i}">${p.hex.toUpperCase()}</span>
          </div>
        </div>`,
      )
      .join('');
  };

  const renderCompositions = (): void => {
    const pa = primary.assets;
    const parts: string[] = [];
    parts.push(`
      <div class="dlv-comp">
        <div class="dlv-comp-head">
          <input class="dlv-input dlv-comp-name" data-primary-name maxlength="45" value="${escAttr(primary.name)}" aria-label="Primary composition name">
          <span class="dlv-tag">From canvas</span>
        </div>
        <div class="dlv-variants">
          ${DELIVERY_VARIANTS.filter((v) => pa[v])
            .map((v) => `<figure class="dlv-variant" title="${VARIANT_LABEL[v]}"><div class="dlv-thumb" style="background:${thumbBg(v)}"><img src="${pa[v]!.dataUrl}" alt=""></div><figcaption>${VARIANT_LABEL[v]}</figcaption></figure>`)
            .join('')}
        </div>
        ${primaryArt ? '' : '<p class="dlv-inline-warn">No artwork on the canvas yet. Close this panel, fill cells or draw shapes, then reopen.</p>'}
        <p class="dlv-note dlv-tight">Auto-derived from the live logo as tight, transparent SVG. Edit the canvas, then reopen to refresh.</p>
      </div>
    `);
    for (const comp of uploadedComps) {
      parts.push(`
        <div class="dlv-comp">
          <div class="dlv-comp-head">
            <input class="dlv-input dlv-comp-name" data-comp-name="${comp.id}" maxlength="45" value="${escAttr(comp.name)}" aria-label="Composition name">
            <button type="button" class="btn-icon-sm" data-comp-remove="${comp.id}" title="Remove composition" aria-label="Remove composition">${icon('x', 15)}</button>
          </div>
          ${DELIVERY_VARIANTS.map((v) => {
            const a = comp.assets[v];
            return `
              <div class="dlv-up-row">
                <span class="dlv-up-label">${VARIANT_LABEL[v]}</span>
                ${
                  a
                    ? `<div class="dlv-up-status">
                         <span class="dlv-thumb dlv-thumb-sm" style="background:${thumbBg(v)}"><img src="${a.dataUrl}" alt=""></span>
                         <span class="dlv-up-ready">SVG ready</span>
                         <button type="button" class="btn btn-ghost btn-sm" data-comp-clear="${comp.id}" data-variant="${v}">Remove</button>
                       </div>`
                    : `<input type="file" class="dlv-file" accept=".svg,image/svg+xml" data-comp-upload="${comp.id}" data-variant="${v}" aria-label="Upload ${VARIANT_LABEL[v]} SVG">`
                }
              </div>`;
          }).join('')}
        </div>
      `);
    }
    compsEl.innerHTML = parts.join('');
    addCompBtn.disabled = uploadedComps.length >= 11;
  };

  const syncControls = (): void => {
    side.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('[data-dlv]').forEach((el) => {
      const key = el.dataset.dlv as keyof DeliveryConfig | undefined;
      if (!key) return;
      const value = config[key];
      if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = Boolean(value);
      else el.value = String(value ?? '');
    });
    side.querySelectorAll<HTMLInputElement>('[data-dlv-format]').forEach((el) => {
      const key = el.dataset.dlvFormat as keyof DeliveryConfig['formats'];
      el.checked = config.formats[key];
    });
    side.querySelectorAll<HTMLInputElement>('[data-dlv-size]').forEach((el) => {
      el.checked = config.sizes.includes(Number(el.dataset.dlvSize));
    });
    greyValue.textContent = config.greyColor.toUpperCase();
  };

  const onConfigChanged = (): void => {
    approved = false;
    approvedBox.checked = false;
    statusEl.textContent = '';
    persistSoon();
    refreshSoon();
  };

  // ---- sidebar events ----------------------------------------------------------

  const onSideInput = (e: Event): void => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement)) return;
    if (t.closest('#dlv-compositions') || t.closest('#dlv-palette-editor')) return;
    if (t.id === 'dlv-approved') {
      approved = (t as HTMLInputElement).checked;
      statusEl.textContent = '';
      return;
    }
    const draft = config as unknown as Record<string, unknown>;
    const fmt = t.dataset.dlvFormat;
    if (fmt) {
      config.formats[fmt as keyof DeliveryConfig['formats']] = (t as HTMLInputElement).checked;
      onConfigChanged();
      return;
    }
    const sizeRaw = t.dataset.dlvSize;
    if (sizeRaw) {
      const n = Number(sizeRaw);
      const on = (t as HTMLInputElement).checked;
      config.sizes = on ? [...new Set([...config.sizes, n])].sort((a, b) => a - b) : config.sizes.filter((s) => s !== n);
      onConfigChanged();
      return;
    }
    const field = t.dataset.dlv;
    if (!field) return;
    if (t instanceof HTMLInputElement && t.type === 'checkbox') {
      draft[field] = t.checked;
    } else if (t instanceof HTMLInputElement && t.type === 'number') {
      const min = Number(t.dataset.min ?? 0);
      const max = Number(t.dataset.max ?? 100000);
      const n = Number(t.value);
      draft[field] = t.value !== '' && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : Number(config[field as keyof DeliveryConfig] ?? 0);
    } else {
      const maxLen = t instanceof HTMLSelectElement ? -1 : t.maxLength;
      const clipped = maxLen > 0 ? t.value.slice(0, maxLen) : t.value;
      draft[field] = clipped;
      if (field === 'brand') config.brandAuto = false;
      if (field === 'greyColor') greyValue.textContent = clipped.toUpperCase();
    }
    onConfigChanged();
  };

  side.addEventListener('input', onSideInput);
  side.addEventListener('change', onSideInput);

  paletteEl.addEventListener('input', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement)) return;
    const idx = Number(t.dataset.palIndex);
    const entry = config.palette[idx];
    if (!entry || !Number.isInteger(idx)) return;
    if (t.dataset.palKey === 'hex') {
      if (!/^#[0-9a-f]{6}$/i.test(t.value)) return;
      entry.hex = t.value.toLowerCase();
      const hx = paletteEl.querySelector<HTMLElement>(`[data-pal-hex="${idx}"]`);
      if (hx) hx.textContent = t.value.toUpperCase();
    } else if (t.dataset.palKey === 'name') {
      entry.name = t.value.slice(0, 45);
    } else return;
    config.paletteAuto = false;
    onConfigChanged();
  });

  syncPaletteBtn.addEventListener('click', () => {
    config.paletteAuto = true;
    config.palette = derivePalette(primaryArt?.weightedColors ?? []);
    renderPaletteEditor();
    onConfigChanged();
    notice('Palette synced from the colours on the canvas.', 'ok');
  });

  // ---- composition events ------------------------------------------------------

  const prettyName = (fileName: string): string =>
    fileName
      .replace(/\.svg$/i, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .slice(0, 45) || 'Composition';

  const readSvgFile = async (file: File): Promise<ReturnType<typeof importSvg>> => {
    if (file.size > 3_000_000) throw new Error('SVG exceeds the 3 MB import limit.');
    const asset = importSvg(await file.text());
    await verifySvgRenders(asset.dataUrl);
    return asset;
  };

  compsEl.addEventListener('input', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement)) return;
    if (t.dataset.primaryName !== undefined) {
      const name = t.value.slice(0, 45) || 'Primary';
      config.primaryName = name;
      primary.name = name;
      onConfigChanged();
    } else if (t.dataset.compName) {
      const comp = uploadedComps.find((c) => c.id === t.dataset.compName);
      if (comp) {
        comp.name = t.value.slice(0, 45) || 'Composition';
        onConfigChanged();
      }
    }
  });

  compsEl.addEventListener('change', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement)) return;
    const compId = t.dataset.compUpload;
    const variant = t.dataset.variant as DeliveryVariant | undefined;
    if (!compId || !variant) return;
    const comp = uploadedComps.find((c) => c.id === compId);
    const file = t.files?.[0];
    t.value = '';
    if (!comp || !file) return;
    void (async () => {
      try {
        const asset = await readSvgFile(file);
        comp.assets[variant] = { ...asset, source: 'upload' };
        renderCompositions();
        onConfigChanged();
        notice(`${comp.name}: ${VARIANT_LABEL[variant]} artwork added.`, 'ok');
      } catch (err) {
        notice(err instanceof Error ? err.message : 'The SVG could not be imported.', 'error');
      }
    })();
  });

  compsEl.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-comp-remove], [data-comp-clear]');
    if (!t) return;
    if (t.dataset.compRemove) {
      uploadedComps = uploadedComps.filter((c) => c.id !== t.dataset.compRemove);
      renderCompositions();
      onConfigChanged();
    } else if (t.dataset.compClear && t.dataset.variant) {
      const comp = uploadedComps.find((c) => c.id === t.dataset.compClear);
      if (comp) {
        delete comp.assets[t.dataset.variant as DeliveryVariant];
        renderCompositions();
        onConfigChanged();
      }
    }
  });

  addCompBtn.addEventListener('click', () => compFile.click());
  compFile.addEventListener('change', () => {
    const files = Array.from(compFile.files ?? []);
    compFile.value = '';
    if (!files.length) return;
    void (async () => {
      let added = 0;
      for (const file of files) {
        if (uploadedComps.length >= 11) {
          notice('Maximum 12 compositions (primary + 11 uploaded).', 'error');
          break;
        }
        try {
          const asset = await readSvgFile(file);
          uploadedComps.push({
            id: `u${nextUploadId++}`,
            name: prettyName(file.name),
            kind: 'upload',
            assets: { color: { ...asset, source: 'upload' } },
          });
          added++;
        } catch (err) {
          notice(`${file.name}: ${err instanceof Error ? err.message : 'The SVG could not be imported.'}`, 'error');
        }
      }
      if (added) {
        renderCompositions();
        onConfigChanged();
        notice(`${added} composition${added === 1 ? '' : 's'} added as full-colour SVG. Upload other variants as needed.`, 'ok');
      }
    })();
  });

  // ---- PDF attachment ------------------------------------------------------------

  pdfInput.addEventListener('change', () => {
    const file = pdfInput.files?.[0];
    pdfInput.value = '';
    if (!file) return;
    void (async () => {
      try {
        if (file.size > 50_000_000) throw new Error('Attached PDF exceeds 50 MB.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        const signature = new TextDecoder().decode(bytes.slice(0, 5));
        if (signature !== '%PDF-') throw new Error('Attachment is not a recognizable PDF.');
        attachedPdf = { name: file.name, bytes };
        pdfHint.textContent = `Attached: ${file.name} (${formatBytes(file.size)})`;
        notice('Guidelines PDF attached to the delivery package.', 'ok');
      } catch (err) {
        attachedPdf = null;
        pdfHint.textContent = PDF_HINT_IDLE;
        notice(err instanceof Error ? err.message : 'The PDF could not be attached.', 'error');
      }
    })();
  });

  // ---- preview fit & guide validation ----------------------------------------------

  const fitPreview = (): void => {
    if (!dlg.open) return;
    const available = previewEl.clientWidth - 56;
    const pageWidth = (210 / 25.4) * 96;
    const zoom = Math.max(0.3, Math.min(1, available / pageWidth));
    guideEl.style.setProperty('--dlv-zoom', String(Math.round(zoom * 1000) / 1000));
  };
  window.addEventListener('resize', fitPreview);

  const validateGuide = async (): Promise<void> => {
    refreshNow();
    await document.fonts.ready;
    const imgs = Array.from(guideEl.querySelectorAll('img'));
    await Promise.all(imgs.map((img) => (typeof img.decode === 'function' ? img.decode().catch(() => undefined) : Promise.resolve())));
    const maxHeight = (297 * 96) / 25.4 + 3;
    const overflowing: number[] = [];
    guideEl.classList.add('dlv-measuring');
    try {
      Array.from(guideEl.querySelectorAll<HTMLElement>('.page')).forEach((page, i) => {
        if (page.getBoundingClientRect().height > maxHeight) overflowing.push(i + 1);
      });
    } finally {
      guideEl.classList.remove('dlv-measuring');
    }
    if (overflowing.length) throw new Error(`Some pages exceed A4 height: ${overflowing.join(', ')}. Shorten text or adjust the layout.`);
  };

  // ---- HTML & print ------------------------------------------------------------------

  const saveHtml = async (): Promise<void> => {
    if (busy) return;
    try {
      await validateGuide();
      const html = standaloneGuidelinesHtml(config, guideEl.innerHTML);
      downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), `${slug(config.brand)}-Brand-Guidelines.html`);
      notice('Brand guidelines saved as a standalone HTML file.', 'ok');
    } catch (err) {
      notice(err instanceof Error ? err.message : 'Could not save the guidelines.', 'error');
    }
  };

  const printGuide = async (): Promise<void> => {
    if (busy) return;
    try {
      await validateGuide();
      const guideHtml = renderGuide(config, compositions).html;
      const desktop = window.logoDesktop;
      if (desktop?.printGuide) {
        // Desktop build: render the standalone document in a hidden window and
        // print it with backgrounds enabled through the native print dialog.
        const result = await desktop.printGuide(standaloneGuidelinesHtml(config, guideHtml));
        if (!result.ok && result.error && !/cancel/i.test(result.error)) {
          notice(`Printing failed: ${result.error}`, 'error');
        }
        return;
      }
      printRoot.innerHTML = `<div class="dlv-guide">${guideHtml}</div>`;
      document.body.classList.add('printing-delivery');
      try {
        window.print();
      } finally {
        document.body.classList.remove('printing-delivery');
        printRoot.innerHTML = '';
      }
    } catch (err) {
      notice(err instanceof Error ? err.message : 'Could not prepare the print document.', 'error');
    }
  };

  // ---- ZIP export --------------------------------------------------------------------

  const setBusy = (value: boolean): void => {
    exportBtn.disabled = value;
    saveHtmlBtn.disabled = value;
    printBtn.disabled = value;
    closeBtn.disabled = value;
    side.classList.toggle('dlv-locked', value);
  };

  const doExport = async (pre: PreflightResult): Promise<void> => {
    busy = true;
    setBusy(true);
    dlg.classList.add('is-busy');
    const report = (msg: string): void => {
      statusEl.textContent = msg;
      exportLabel.textContent = msg;
    };
    try {
      report('Checking document…');
      await validateGuide();

      const c = JSON.parse(JSON.stringify(config)) as DeliveryConfig;
      const comps = compositions;
      const brand = slug(c.brand || 'Brand');
      const version = slug(c.version || '1.0');
      const root = `${brand}_Logo-Delivery_v${version}/`;
      const entries: Array<{ path: string; data: Uint8Array }> = [];
      const paths = new Set<string>();
      const encoder = new TextEncoder();
      let totalBytes = 0;
      const add = (path: string, data: string | Uint8Array): void => {
        const full = root + path;
        if (paths.has(full)) throw new Error(`Duplicate delivery path: ${path}`);
        const bytes = typeof data === 'string' ? encoder.encode(data) : data;
        totalBytes += bytes.length;
        if (totalBytes > 350 * 1024 * 1024) throw new Error('Delivery exceeds the 350 MB browser safety limit. Select fewer PNG sizes.');
        paths.add(full);
        entries.push({ path: full, data: bytes });
      };

      add('00_START-HERE/READ-ME-FIRST.txt', buildReadme(c, comps));
      add(`01_BRAND-GUIDELINES/${brand}-Brand-Guidelines.html`, standaloneGuidelinesHtml(c, renderGuide(c, comps).html));
      if (attachedPdf) add(`01_BRAND-GUIDELINES/${brand}-Brand-Guidelines.pdf`, attachedPdf.bytes);

      const allAssets = comps.reduce((n, comp) => n + Object.keys(comp.assets).length, 0);
      const light = c.palette.find((p) => p.role === 'Light')?.hex ?? '#ffffff';
      const dark = c.palette.find((p) => p.role === 'Dark')?.hex ?? '#101828';
      let completed = 0;

      for (let i = 0; i < comps.length; i++) {
        const comp = comps[i];
        const layoutName = slug(comp.name);
        const folder = `${String(i + 1).padStart(2, '0')}_${layoutName}`;

        for (const key of DELIVERY_VARIANTS) {
          const asset = comp.assets[key];
          if (!asset) continue;
          const variant = slug(VARIANT_LABEL[key]);
          const base = `${brand}_${layoutName}_${variant}`;
          const dir = `02_LOGO-FILES/${folder}/${variant}/`;
          if (c.formats.svg) add(`${dir}SVG/${base}_v${version}.svg`, asset.svg);
          if (c.formats.png) {
            for (const size of c.sizes) {
              report(`Artwork ${completed + 1}/${allAssets} · ${size}px`);
              const data = await rasterizeAsset(asset, size, null);
              add(`${dir}PNG/${base}_${size}px_v${version}.png`, data);
              await tick();
            }
          }
          completed++;
        }

        if (c.formats.previews) {
          const bgList: Array<[string, string, DeliveryVariant]> = [
            ['Light', light, c.lightVariant],
            ['Grey', c.greyColor, c.greyVariant],
            ['Dark', dark, c.darkVariant],
          ];
          for (const [name, bg, key] of bgList) {
            const asset = comp.assets[key];
            if (!asset) continue;
            report(`Preview · ${comp.name} · ${name}`);
            const data = await rasterizeAsset(asset, 1600, bg);
            add(`08_PREVIEWS/${folder}/${brand}_${layoutName}_${name}-Background.png`, data);
            await tick();
          }
        }
      }

      add('03_BRAND-COLORS/Color-Palette.json', buildPaletteJson(c));
      add('03_BRAND-COLORS/Brand-Tokens.css', buildCssTokens(c));
      add('03_BRAND-COLORS/Brand-Tokens.json', buildDesignTokensJson(c));
      add('03_BRAND-COLORS/Print-Color-Notes.txt', buildPrintNotes(c));
      add('04_TYPOGRAPHY/Font-Information.txt', buildFontInfo(c));
      add('09_LEGAL-AND-LICENSES/Usage-Rights.txt', buildRightsText(c));
      add(
        '00_START-HERE/Delivery-Manifest.json',
        buildManifest({
          config: c,
          compositions: comps,
          generator: `${APP_NAME} ${VERSION_LABEL}`,
          generatedAt: new Date().toISOString(),
          attachedGuidelinesPDF: Boolean(attachedPdf),
          preflightWarnings: pre.warnings.map((w) => w.message),
          files: entries.map((e) => ({ path: e.path.slice(root.length), bytes: e.data.length })),
        }),
      );

      report('Packaging ZIP…');
      await tick();
      const zip = await makeZip(entries);
      downloadBlob(zip, `${brand}_Logo-Delivery_v${version}.zip`);
      statusEl.textContent = `Export complete.\n${entries.length} files\n${formatBytes(zip.size)}`;
      notice(`Delivery package ready: ${entries.length} files, ${formatBytes(zip.size)}.`, 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed.';
      statusEl.textContent = `Export failed: ${msg}`;
      notice(`Export failed: ${msg}`, 'error');
    } finally {
      busy = false;
      setBusy(false);
      dlg.classList.remove('is-busy');
      exportLabel.textContent = 'Export ZIP';
    }
  };

  const exportZip = async (): Promise<void> => {
    if (busy) return;
    const pre = refreshNow();
    if (pre.problems.length) {
      statusEl.textContent = pre.problems.map((p) => `• ${p.message}`).join('\n');
      notice(`Required correction: ${pre.problems[0].message}`, 'error');
      return;
    }
    if (!approved) {
      notice('Tick the designer approval checkbox before exporting.', 'error');
      approvedBox.focus();
      return;
    }
    if (pre.warnings.length) {
      const ok = await confirmDialog({
        title: 'Review before export',
        message: pre.warnings.map((w) => `• ${w.message}`).join('\n'),
        ok: 'Export anyway',
      });
      if (!ok) return;
    }
    await doExport(pre);
  };

  // ---- dialog lifecycle ----------------------------------------------------------------

  exportBtn.addEventListener('click', () => void exportZip());
  saveHtmlBtn.addEventListener('click', () => void saveHtml());
  printBtn.addEventListener('click', () => void printGuide());
  closeBtn.addEventListener('click', () => {
    if (!busy) dlg.close();
  });
  dlg.addEventListener('cancel', (e) => {
    if (busy) e.preventDefault();
  });
  dlg.addEventListener('close', () => persistNow());

  const open = async (): Promise<void> => {
    if (dlg.open || busy) return;
    if (!initialized) {
      const stored = loadDeliveryState(store.doc.name);
      config = stored.config;
      await importStoredUploads(stored.uploads);
      initialized = true;
    }
    approved = false;
    approvedBox.checked = false;
    attachedPdf = null;
    pdfInput.value = '';
    pdfHint.textContent = PDF_HINT_IDLE;
    statusEl.textContent = '';
    noticeEl.hidden = true;
    syncFromCanvas();
    syncControls();
    renderCompositions();
    renderPaletteEditor();
    refreshNow();
    dlg.showModal();
    fitPreview();
    persistSoon();
  };

  return { open: () => void open() };
}
