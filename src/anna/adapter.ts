/**
 * Anna OS host adapter. Every platform-specific behaviour lives behind this
 * module and is only active when the app runs inside an Anna window
 * (`?wid=…`). Web and Electron builds never take these branches.
 */
import {
  ANNA_ENERGY_ESTIMATE,
  annaCopy,
  buildAnnaRequest,
  classifyAnnaError,
  isSystemRoleError,
  type AnnaCopy,
} from './host';
import type { LogoDocument } from '../model/document';

const SDK_URL = '/static/anna-apps/_sdk/latest/index.js';
const DOC_KEY = 'project/document.v1';
const DOC_META_KEY = 'project/document.v1.savedAt';
const REQUEST_DEADLINE_MS = 120_000;

interface AnnaRuntime {
  storage: {
    get(args: { key: string; scope: 'app' }): Promise<unknown>;
    set(args: { key: string; value: unknown; scope: 'app' }): Promise<unknown>;
  };
  llm: {
    complete(args: Record<string, unknown>): Promise<{ content?: unknown; text?: string; stopReason?: string }>;
  };
  chat?: {
    append_artifact(args: { artifact: { kind: string; summary?: string; data?: unknown } }): Promise<unknown>;
  };
  window?: { set_title(args: { title: string }): Promise<unknown> };
  onThemeChange?: (fn: (evt: { theme?: string }) => void) => void;
  onLocaleChange?: (fn: (evt: { lang?: string }) => void) => void;
  runtimeState?: { theme?: string; locale?: string; lang?: string };
  theme?: string;
  locale?: string;
}

let runtime: AnnaRuntime | null = null;
let connected = false;
let connecting: Promise<boolean> | null = null;
let copy: AnnaCopy = annaCopy('en');
let docRevision = 0;

export const isAnnaWindow = (): boolean => {
  try {
    return typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('wid');
  } catch {
    return false;
  }
};

/** True only after the host SDK connected successfully. */
export const annaActive = (): boolean => connected;

export const annaCopyNow = (): AnnaCopy => copy;

export const ANNA_ENERGY = ANNA_ENERGY_ESTIMATE;

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error('APP_TIMEOUT: the host did not answer in time') as Error & { code?: string };
      err.code = 'APP_TIMEOUT';
      reject(err);
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function applyTheme(theme?: string): void {
  if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
}

function applyLocale(locale?: string): void {
  copy = annaCopy(locale);
}

/** Connects once; resolves false (never throws) when the host is unavailable. */
export function connectAnna(): Promise<boolean> {
  if (!isAnnaWindow()) return Promise.resolve(false);
  if (connecting) return connecting;
  connecting = (async () => {
    try {
      const sdk = (await import(/* @vite-ignore */ SDK_URL)) as { AnnaAppRuntime: { connect(): Promise<AnnaRuntime> } };
      const rt = await sdk.AnnaAppRuntime.connect();
      runtime = rt;
      connected = true;
      (window as unknown as { LOGO_GRID_ANNA?: boolean }).LOGO_GRID_ANNA = true;
      const initialTheme = rt.runtimeState?.theme ?? rt.theme;
      applyTheme(initialTheme);
      const initialLocale = rt.runtimeState?.locale ?? rt.runtimeState?.lang ?? rt.locale;
      applyLocale(initialLocale);
      try {
        rt.onThemeChange?.((evt) => applyTheme(evt?.theme));
      } catch {
        /* theme events are optional */
      }
      try {
        rt.onLocaleChange?.((evt) => applyLocale(evt?.lang));
      } catch {
        /* locale events are optional */
      }
      try {
        await rt.window?.set_title({ title: 'Logo Grid Studio' });
      } catch {
        /* title is cosmetic */
      }
      return true;
    } catch (err) {
      console.warn('[anna] host unavailable, running standalone:', err);
      connected = false;
      runtime = null;
      return false;
    }
  })();
  return connecting;
}

function readStoredValue(res: unknown): unknown {
  if (res === null || res === undefined) return null;
  if (typeof res !== 'object') return res;
  const r = res as Record<string, unknown>;
  if (r.exists === false) return null;
  if ('value' in r) return r.value;
  const data = r.data as Record<string, unknown> | undefined;
  if (data && typeof data === 'object' && 'value' in data) return data.value;
  return null;
}

/** APS-first restore. Returns null when absent or the host is unreachable. */
export async function annaLoadDoc(): Promise<LogoDocument | null> {
  if (!connected || !runtime) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await withDeadline(runtime.storage.get({ key: DOC_KEY, scope: 'app' }), 15_000);
      const value = readStoredValue(res);
      return value && typeof value === 'object' ? (value as LogoDocument) : null;
    } catch {
      if (attempt === 1) return null;
      await delay(200);
    }
  }
  return null;
}

/** Mirrors the document to APS. Resolves true only when the write was accepted. */
export async function annaSaveDoc(doc: LogoDocument): Promise<boolean> {
  if (!connected || !runtime) return false;
  const rev = ++docRevision;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await withDeadline(
        runtime.storage.set({ key: DOC_KEY, value: doc, scope: 'app' }),
        15_000,
      );
      if (rev === docRevision) {
        try {
          await runtime.storage.set({ key: DOC_META_KEY, value: Date.now(), scope: 'app' });
        } catch {
          /* timestamp is advisory */
        }
      }
      return true;
    } catch {
      if (attempt === 1) return false;
      await delay(300);
    }
  }
  return false;
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        const p = part as { text?: string; type?: string };
        return typeof p?.text === 'string' ? p.text : '';
      })
      .join('');
  }
  if (content && typeof content === 'object') {
    const c = content as { text?: string };
    if (typeof c.text === 'string') return c.text;
  }
  return '';
}

export interface AnnaCompletion {
  text: string;
  stopReason: string;
  truncated: boolean;
}

/**
 * One bounded, observable, fail-closed completion against the host LLM.
 * Retries at most once (provider errors), folds a rejected system role once,
 * and never restarts a request after the deadline elapsed.
 */
export async function annaComplete(opts: {
  system: string;
  user: string;
  maxTokens: number;
  temperature: number | null;
}): Promise<AnnaCompletion> {
  if (!connected || !runtime) {
    throw new Error(classifyAnnaError(new Error('not_implemented'), copy).message);
  }
  const rt = runtime;
  const base = buildAnnaRequest(opts.system, opts.user, opts.maxTokens, opts.temperature);
  let request: Record<string, unknown> = { ...base };
  let folded = false;
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const reply = await withDeadline(rt.llm.complete(request), REQUEST_DEADLINE_MS);
      const text = textOf(reply?.content ?? reply?.text);
      const stopReason = String(reply?.stopReason ?? 'endTurn');
      if (!text.trim()) {
        lastErr = new Error('APP_PROVIDER_ERROR: the model returned no text');
        if (attempt === 2) break;
        await delay(250);
        continue;
      }
      return { text, stopReason, truncated: stopReason === 'maxTokens' || stopReason === 'length' };
    } catch (err) {
      lastErr = err;
      const cls = classifyAnnaError(err, copy);
      if (cls.final || !cls.retryable) break;
      if (isSystemRoleError(err) && !folded) {
        folded = true;
        request = {
          messages: [{ role: 'user', content: `${opts.system}\n\n${opts.user}` }],
          maxTokens: base.maxTokens,
          ...(base.temperature === undefined ? {} : { temperature: base.temperature }),
          thinking: false,
        };
        continue;
      }
      if (attempt === 2) break;
      await delay(250);
    }
  }
  const cls = classifyAnnaError(lastErr, copy);
  const out = new Error(cls.message) as Error & { code?: string };
  out.code = cls.code;
  throw out;
}

/** Posts a small result card back to the Anna conversation. */
export async function annaAppendArtifact(summary: string, data: unknown): Promise<void> {
  if (!connected || !runtime?.chat) return;
  try {
    await runtime.chat.append_artifact({ artifact: { kind: 'text', summary, data } });
  } catch {
    /* the card is a convenience; never fail generation because of it */
  }
}
