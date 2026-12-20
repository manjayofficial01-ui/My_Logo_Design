import { type LogoDocument, buildDocArrangement, stylesFromDoc } from '../model/document';
import { buildSvg } from '../export/svg';
import { confirmDialog, toast } from '../app/ui';
import type { EditorStore } from '../app/store';
import { demoConcepts } from './demo';
import { describeDesign, parseConcepts, renderConcept, type ConceptSpec } from './concept';
import { buildPrompts } from './prompt';
import { AiError, complete, listModels, testModel } from './providers';
import { ANNA_ENERGY, annaActive, annaAppendArtifact, annaComplete, annaCopyNow, isAnnaWindow } from '../anna/adapter';
import { clampMaxTokens, needsEnergyConfirm } from '../anna/host';
import { DEFAULT_BASE, DEFAULT_MODEL, STYLE_HINTS, type AiSettings, type ProviderKind } from './types';

const KEY = 'my_logo_design.ai.v1';

const $ = <T extends Element = HTMLElement>(sel: string): T => {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el as T;
};

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

interface Saved {
  provider?: ProviderKind;
  keys?: Partial<Record<ProviderKind, string>>;
  urls?: Partial<Record<ProviderKind, string>>;
  models?: Partial<Record<ProviderKind, string>>;
  temperature?: number | null;
  count?: number;
  context?: boolean;
  hints?: string[];
}

function loadSaved(): Saved {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved;
  } catch {
    return {};
  }
}

/** The AI logo concept panel: brief in, several editable logo concepts out. */
export function createAiPanel(store: EditorStore): { open: () => void } {
  const dlg = $<HTMLDialogElement>('#ai-dialog');
  const brief = $<HTMLTextAreaElement>('#ai-brief');
  const chips = $<HTMLElement>('#ai-chips');
  const count = $<HTMLInputElement>('#ai-count');
  const countOut = $<HTMLOutputElement>('#ai-count-out');
  const context = $<HTMLInputElement>('#ai-context');
  const providerSel = $<HTMLSelectElement>('#ai-provider');
  const keyField = $<HTMLElement>('#ai-key-field');
  const urlField = $<HTMLElement>('#ai-url-field');
  const presetField = $<HTMLElement>('#ai-preset-field');
  const preset = $<HTMLSelectElement>('#ai-preset');
  const key = $<HTMLInputElement>('#ai-key');
  const url = $<HTMLInputElement>('#ai-url');
  const model = $<HTMLInputElement>('#ai-model');
  const modelField = $<HTMLElement>('#ai-model-field');
  const actionsRow = $<HTMLElement>('#ai-actions-row');
  const providerHint = $<HTMLElement>('#ai-provider-hint');
  const defaultProviderHint = providerHint.textContent ?? '';
  const models = $<HTMLDataListElement>('#ai-models');
  const fetchBtn = $<HTMLButtonElement>('#ai-fetch');
  const testBtn = $<HTMLButtonElement>('#ai-test');
  const testOut = $<HTMLElement>('#ai-test-result');
  const temp = $<HTMLInputElement>('#ai-temp');
  const tempOut = $<HTMLOutputElement>('#ai-temp-out');
  const summary = $<HTMLElement>('#ai-provider-summary');
  const generate = $<HTMLButtonElement>('#ai-generate');
  const status = $<HTMLElement>('#ai-status');
  const results = $<HTMLElement>('#ai-results');
  const empty = $<HTMLElement>('#ai-empty');

  const saved = loadSaved();
  const annaWindow = isAnnaWindow();
  if (annaWindow) {
    // Inside Anna the host bills AI calls to Energy; direct provider endpoints are not used.
    providerSel.querySelectorAll('option').forEach((o) => {
      if (o.value !== 'demo' && o.value !== 'anna') o.remove();
    });
    providerSel.insertAdjacentHTML('beforeend', `<option value="anna">${esc(annaCopyNow().providerName)}</option>`);
  }
  const s: AiSettings = {
    provider: saved.provider ?? (annaWindow ? 'anna' : 'demo'),
    apiKey: '',
    baseUrl: '',
    model: '',
    temperature: saved.temperature === undefined ? 0.9 : saved.temperature,
    count: saved.count ?? 4,
    context: saved.context ?? true,
  };
  // A provider saved inside Anna must not leak into a standalone web/desktop window.
  if (s.provider === 'anna' && !annaWindow) s.provider = 'demo';
  const hints = new Set(saved.hints ?? []);
  let busy = false;

  const settings = (): AiSettings => ({
    ...s,
    apiKey: key.value,
    baseUrl: url.value,
    model: model.value.trim() || DEFAULT_MODEL[s.provider],
  });

  const persist = (): void => {
    const k = saved.keys ?? (saved.keys = {});
    const u = saved.urls ?? (saved.urls = {});
    const m = saved.models ?? (saved.models = {});
    // Only the fields that belong to the current provider are meaningful right now.
    if (!keyField.hidden) k[s.provider] = key.value;
    if (!urlField.hidden) u[s.provider] = url.value;
    m[s.provider] = model.value;
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({
          provider: s.provider,
          keys: k,
          urls: u,
          models: m,
          temperature: temp.value === '' ? null : Number(temp.value),
          count: s.count,
          context: s.context,
          hints: [...hints],
        } satisfies Saved),
      );
    } catch {
      /* storage may be unavailable */
    }
  };

  const syncProvider = (): void => {
    const p = s.provider;
    providerSel.value = p;
    const isDemo = p === 'demo';
    const isAnna = p === 'anna';
    // Hosted providers have fixed endpoints; custom and local servers take a base URL.
    const fixedUrl = p === 'openai' || p === 'anthropic' || p === 'gemini';
    keyField.hidden = isDemo || isAnna;
    urlField.hidden = isDemo || fixedUrl || isAnna;
    presetField.hidden = p !== 'local';
    modelField.hidden = isAnna;
    actionsRow.hidden = isAnna;
    // Energy transparency: the control itself carries the upfront estimate.
    if (isAnna) {
      generate.dataset.energyLabel = annaCopyNow().energyLabel;
      generate.title = annaCopyNow().aiNote;
      providerHint.textContent = annaCopyNow().aiNote;
    } else {
      delete generate.dataset.energyLabel;
      generate.removeAttribute('title');
      providerHint.textContent = defaultProviderHint;
    }
    key.value = saved.keys?.[p] ?? '';
    url.value = saved.urls?.[p] || DEFAULT_BASE[p];
    model.value = saved.models?.[p] ?? '';
    model.placeholder = DEFAULT_MODEL[p];
    summary.textContent = isAnna ? annaCopyNow().energyLabel : isDemo ? 'offline, no network' : model.value || DEFAULT_MODEL[p];
  };

  const syncChips = (): void => {
    chips.innerHTML = STYLE_HINTS.map((h) => `<button type="button" class="chip${hints.has(h) ? ' on' : ''}" data-hint="${h}">${h}</button>`).join('');
  };

  const syncCount = (): void => {
    count.value = String(s.count);
    countOut.textContent = String(s.count);
  };

  const syncTemp = (): void => {
    tempOut.textContent = temp.value === '' ? 'model default' : temp.value;
  };

  chips.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-hint]');
    if (!b) return;
    const h = b.dataset.hint!;
    if (hints.has(h)) hints.delete(h);
    else hints.add(h);
    syncChips();
    persist();
  });
  count.addEventListener('input', () => {
    s.count = Number(count.value);
    syncCount();
    persist();
  });
  context.addEventListener('change', () => {
    s.context = context.checked;
    persist();
  });
  providerSel.addEventListener('change', () => {
    s.provider = providerSel.value as ProviderKind;
    // Load the new provider's fields first, so persisting stores its values, not the previous one's.
    syncProvider();
    persist();
    testOut.textContent = '';
  });
  preset.addEventListener('change', () => {
    if (preset.value) {
      url.value = preset.value;
      persist();
    }
  });
  for (const el of [key, url, model]) el.addEventListener('input', () => persist());
  temp.addEventListener('input', () => {
    syncTemp();
    persist();
  });
  if (saved.temperature === null) temp.value = '';
  context.checked = s.context;
  syncChips();
  syncCount();
  syncTemp();
  syncProvider();

  const setBusy = (on: boolean, label?: string): void => {
    busy = on;
    generate.disabled = on;
    fetchBtn.disabled = on;
    testBtn.disabled = on;
    generate.innerHTML = on ? label ?? 'Working…' : 'Generate concepts';
    if (on) status.textContent = label ?? '';
  };

  const showError = (err: unknown): void => {
    const msg = err instanceof Error ? err.message : String(err);
    results.querySelectorAll('.skeleton').forEach((el) => el.remove());
    empty.hidden = false;
    empty.classList.add('ai-error');
    empty.textContent = msg;
    status.textContent = '';
  };

  const clearError = (): void => {
    empty.classList.remove('ai-error');
    empty.textContent = 'Describe your idea, then generate. Each concept is a real, fully editable logo: grids, shapes and filled cells.';
  };

  // ---- models: automatic fetch + connectivity test ---------------------------------
  fetchBtn.addEventListener('click', async () => {
    testOut.textContent = '';
    setBusy(true, 'Fetching models…');
    try {
      const list = await listModels(settings());
      models.innerHTML = list.map((m) => `<option value="${esc(m)}"></option>`).join('');
      if (!list.length) throw new AiError('The provider listed no models.');
      if (!model.value.trim() || !list.includes(model.value.trim())) model.value = list[0];
      saved.models = { ...(saved.models ?? {}), [s.provider]: model.value };
      persist();
      status.textContent = `${list.length} model${list.length === 1 ? '' : 's'} available`;
      syncProvider();
    } catch (err) {
      status.textContent = '';
      showError(err);
    } finally {
      setBusy(false);
    }
  });

  testBtn.addEventListener('click', async () => {
    testOut.textContent = 'Testing…';
    setBusy(true, 'Testing model…');
    try {
      const r = await testModel(settings());
      testOut.textContent = `OK · ${r.ms} ms · ${r.reply}`;
      status.textContent = '';
    } catch (err) {
      testOut.textContent = '';
      showError(err);
    } finally {
      setBusy(false);
    }
  });

  // ---- concepts ---------------------------------------------------------------------
  const byName = new Map<string, LogoDocument>();

  const showConcepts = (specs: ConceptSpec[], docs: LogoDocument[], dropped: number): void => {
    results.querySelectorAll('.concept, .skeleton').forEach((el) => el.remove());
    byName.clear();
    const cards = specs
      .map((spec, i) => {
        byName.set(spec.name, docs[i]);
        return (
          `<article class="concept">` +
          `<button type="button" class="concept-thumb" data-open="${esc(spec.name)}" title="Open this concept on the canvas" aria-label="Open ${esc(spec.name)}">${thumbnail(docs[i])}</button>` +
          `<div class="concept-name">${esc(spec.name)}</div>` +
          (spec.rationale ? `<div class="concept-why">${esc(spec.rationale)}</div>` : '') +
          `<div class="concept-actions"><button type="button" class="btn btn-ghost btn-sm" data-open="${esc(spec.name)}">Open</button></div>` +
          `</article>`
        );
      })
      .join('');
    results.insertAdjacentHTML('beforeend', cards);
    empty.hidden = specs.length > 0;
    if (!specs.length) empty.textContent = 'No usable concepts came back. Try a more specific brief or another model.';
    status.textContent = specs.length ? `${specs.length} concept${specs.length === 1 ? '' : 's'}${dropped ? ` · ${dropped} skipped as invalid` : ''}` : '';
  };

  const thumbnail = (doc: LogoDocument): string => {
    const arr = buildDocArrangement(doc);
    return buildSvg(doc, arr, stylesFromDoc(doc, arr), { background: true, grid: false }).replace('<svg ', '<svg aria-hidden="true" focusable="false" ');
  };

  results.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-open]');
    if (!b) return;
    const doc = byName.get(b.dataset.open!);
    if (!doc) return;
    store.replaceDocument(doc);
    dlg.close();
    toast(`Opened "${doc.name}" · fully editable`);
  });

  generate.addEventListener('click', async () => {
    if (busy) return;
    const text = brief.value.trim();
    if (s.provider !== 'demo' && text.length < 4) {
      showError(new AiError('Write a short brief first: the brand, the feeling, the symbols you like.'));
      return;
    }
    clearError();
    const ctx = s.context ? describeDesign(store.doc) : null;
    const styleHints = [...hints];
    const isAnna = s.provider === 'anna';
    if (isAnna) {
      if (!annaActive()) {
        showError(new AiError(annaCopyNow().notConfigured));
        return;
      }
      // Above 20 Energy the host requires an explicit custom-modal confirmation (dormant at Tier 1).
      if (needsEnergyConfirm(ANNA_ENERGY)) {
        const ok = await confirmDialog({
          title: 'Run this AI batch?',
          message: `${annaCopyNow().energyLabel}. ${annaCopyNow().aiNote}`,
          ok: `Run — ~${ANNA_ENERGY} Energy`,
        });
        if (!ok) return;
      }
    }
    // Skeletons while waiting.
    results.querySelectorAll('.concept, .skeleton').forEach((el) => el.remove());
    empty.hidden = true;
    results.insertAdjacentHTML('beforeend', Array.from({ length: s.count }, () => '<div class="skeleton"></div>').join(''));
    setBusy(true, s.provider === 'demo' ? 'Composing…' : 'The model is designing…');
    try {
      let specs: ConceptSpec[];
      let dropped = 0;
      if (s.provider === 'demo') {
        specs = demoConcepts(text || 'logo', s.count, ctx);
      } else {
        const { system, user } = buildPrompts(text, styleHints, s.count, ctx);
        let reply: string;
        if (isAnna) {
          // One stateless completion per batch, thinking off, capped below the sync ceiling.
          const out = await annaComplete({ system, user, maxTokens: clampMaxTokens(2048 + s.count * 400), temperature: s.temperature });
          if (out.truncated) throw new AiError(annaCopyNow().truncated);
          reply = out.text;
        } else {
          reply = await complete(settings(), system, user);
        }
        const parsed = parseConcepts(reply, s.count);
        specs = parsed.concepts;
        dropped = parsed.dropped;
      }
      showConcepts(specs, specs.map(renderConcept), dropped);
      if (isAnna && specs.length) {
        void annaAppendArtifact(`${specs.length} logo concept${specs.length === 1 ? '' : 's'} from “${text.slice(0, 80)}”`, {
          brief: text,
          concepts: specs.map((spec) => ({ name: spec.name, rationale: spec.rationale })),
        });
      }
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  });

  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });

  return { open: () => { dlg.showModal(); brief.focus(); } };
}
