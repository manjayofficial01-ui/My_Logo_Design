import './style.css';
import { createAiPanel } from './ai/aiPanel';
import { createExportDialog } from './app/exportDialog';
import { createDeliveryPanel } from './delivery/deliveryPanel';
import { hydrateIcons } from './app/icons';
import { createAutosave, loadLocal, loadPrefs, savePrefs } from './app/persistence';
import { createRenderer } from './app/render';
import { bindShortcuts, renderShortcuts } from './app/shortcuts';
import { EditorStore } from './app/store';
import { createToolbar } from './app/toolbar';
import { bindCanvas } from './app/tools';
import { createUi, toast } from './app/ui';
import { VERSION_LABEL } from './app/version';
import { Viewport } from './app/viewport';
import { annaActive, annaCopyNow, annaLoadDoc, annaSaveDoc, connectAnna, isAnnaWindow } from './anna/adapter';
import { defaultDocument, sanitizeDocument } from './model/document';

const $ = <T extends Element = HTMLElement>(sel: string): T => {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el as T;
};

function main(): void {
  hydrateIcons();
  renderShortcuts();
  $('#version-badge').textContent = VERSION_LABEL;

  const svg = $<SVGSVGElement>('#canvas');
  const overlay = $<SVGGElement>('#overlay');
  const store = new EditorStore(loadLocal() ?? defaultDocument());

  // Preferences: tool, painting style, grid, snap, toolbar position.
  const prefs = loadPrefs();
  if (prefs.style) store.current = prefs.style;
  if (prefs.styleTarget) store.styleTarget = prefs.styleTarget;
  if (prefs.tool) store.tool = prefs.tool as typeof store.tool;
  if (typeof prefs.showGrid === 'boolean') store.showGrid = prefs.showGrid;
  if (typeof prefs.snap === 'boolean') store.snap = prefs.snap;
  if (typeof prefs.polygonSides === 'number') store.polygonSides = prefs.polygonSides;
  if (prefs.panelCollapsed) document.body.classList.add('panel-collapsed');

  const vp = new Viewport(svg);
  const renderer = createRenderer(svg, store);
  const canvas = bindCanvas(svg, vp, store, overlay, renderer.regionCorners);
  let toolbarPrefs = prefs.toolbar ?? null;
  const saveAll = (): void => {
    savePrefs({
      tool: store.tool,
      style: store.current,
      styleTarget: store.styleTarget,
      showGrid: store.showGrid,
      snap: store.snap,
      polygonSides: store.polygonSides,
      panelCollapsed: document.body.classList.contains('panel-collapsed'),
      toolbar: toolbarPrefs ?? undefined,
    });
  };
  createToolbar(store, $('#canvas-wrap'), toolbarPrefs, (p) => {
    toolbarPrefs = p;
    saveAll();
  });

  const zoomLabel = $('#zoom-label');
  const updateZoom = (): void => {
    zoomLabel.textContent = `${vp.percent}%`;
  };
  vp.onChange(updateZoom);
  updateZoom();

  const shortcutsDlg = $<HTMLDialogElement>('#shortcuts-dialog');
  const exportDialog = createExportDialog(store);
  const ai = createAiPanel(store);
  const delivery = createDeliveryPanel(store);
  const ui = createUi(store, {
    newDocument: () => void ui.newDocument(),
    openProject: () => ui.openProject(),
    saveProject: () => ui.saveProject(),
    exportLogo: () => exportDialog.open(),
    openAi: () => ai.open(),
    openDelivery: () => delivery.open(),
    zoomBy: (f) => vp.zoomBy(f),
    zoomReset: () => vp.zoomTo(1),
    zoomFit: () => vp.fit(),
    showShortcuts: () => shortcutsDlg.showModal(),
  });
  bindShortcuts({
    store,
    vp,
    canvas,
    saveProject: ui.saveProject,
    exportLogo: () => exportDialog.open(),
    showShortcuts: () => shortcutsDlg.showModal(),
  });

  const saveStatus = $('#save-status');
  // Inside Anna the local mirror saves instantly and APS is the durable copy; status reports the real outcome.
  createAutosave(store, 800, async (doc) => (annaActive() ? annaSaveDoc(doc) : true)).onStatus((s) => {
    if (!annaActive()) {
      saveStatus.textContent = s === 'saving' ? 'Saving…' : s === 'error' ? 'Unable to save' : 'Saved locally';
      saveStatus.dataset.state = s === 'error' ? 'error' : s === 'saving' ? 'saving' : 'saved';
      return;
    }
    const copy = annaCopyNow();
    const failed = s === 'error' || s === 'session';
    saveStatus.textContent = s === 'saving' ? copy.saving : failed ? copy.savedSession : copy.savedDurable;
    saveStatus.dataset.state = failed ? 'error' : s === 'saving' ? 'saving' : 'saved';
  });

  // Anna OS: connect the host runtime, then restore the durable project (APS first, local mirror fallback).
  if (isAnnaWindow()) {
    void (async () => {
      const ok = await connectAnna();
      if (!ok) return;
      saveStatus.title = annaCopyNow().storageNote;
      const remote = await annaLoadDoc();
      const doc = remote ? sanitizeDocument(remote) : null;
      if (doc && !store.canUndo && JSON.stringify(doc) !== JSON.stringify(store.doc)) {
        store.replaceDocument(doc, true);
        toast('Restored your project from your Anna account');
      }
    })();
  }

  store.on('ui', saveAll);
  new MutationObserver(saveAll).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // Fit once more now that every panel has its final width (the constructor already fitted once).
  vp.fit();

  if (import.meta.env.DEV) (window as unknown as { __mld: { store: EditorStore } }).__mld = { store };
}

// A boot failure should be visible rather than silently leaving a half-wired UI.
try {
  main();
} catch (err) {
  console.error(err);
  (window as unknown as { __bootError: string }).__bootError = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
}
