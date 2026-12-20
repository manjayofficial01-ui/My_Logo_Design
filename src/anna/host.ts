/**
 * Pure, dependency-free helpers for the Anna OS host.
 *
 * Kept separate from the adapter so Node tests can inspect the Energy table,
 * error classification and copy without a browser or the host SDK.
 */

export type AnnaLocale = string | null | undefined;

/** One AI concept batch = a single llm.complete call with thinking off (Tier 1). */
export const ANNA_ENERGY_ESTIMATE = 2;
/** Tasks estimated above this must pass through a custom in-app confirmation modal. */
export const ANNA_ENERGY_CONFIRM_THRESHOLD = 20;
/** Sync llm.complete output ceiling. */
export const MAX_SYNC_TOKENS = 8192;

export const needsEnergyConfirm = (estimate: number): boolean =>
  Number.isFinite(estimate) && estimate > ANNA_ENERGY_CONFIRM_THRESHOLD;

export const clampMaxTokens = (n: number): number =>
  Math.max(64, Math.min(MAX_SYNC_TOKENS, Math.round(Number.isFinite(n) ? n : 4096)));

export interface AnnaCopy {
  energyLabel: string;
  savedDurable: string;
  savedSession: string;
  saving: string;
  quota: string;
  timeout: string;
  provider: string;
  notConfigured: string;
  truncated: string;
  storageNote: string;
  aiNote: string;
  providerName: string;
}

const COPY: Record<'en' | 'zh', AnnaCopy> = {
  en: {
    energyLabel: `Estimated cost: ~${ANNA_ENERGY_ESTIMATE} Energy`,
    savedDurable: 'Saved to your Anna account',
    savedSession: 'Session only — not saved to your Anna account',
    saving: 'Saving…',
    quota: 'Your Anna Energy allowance is used up. Wait for it to reset or choose another provider.',
    timeout: 'The model did not answer in time. Nothing is retried automatically — try again when you are ready.',
    provider: 'The AI provider returned an error. Try again in a moment.',
    notConfigured: 'Anna AI is not available in this window. Pick another provider in Provider & model.',
    truncated: 'The reply was cut off before every concept was complete. Ask for fewer concepts and try again.',
    storageNote: 'Projects autosave to your Anna account (APS).',
    aiNote: 'Billed to your Anna Energy allowance. One completion per batch, thinking off.',
    providerName: 'Anna account (Energy)',
  },
  zh: {
    energyLabel: `预计消耗：约 ${ANNA_ENERGY_ESTIMATE} 能量`,
    savedDurable: '已保存到你的 Anna 账户',
    savedSession: '仅本次会话有效 — 尚未保存到你的 Anna 账户',
    saving: '正在保存…',
    quota: 'Anna 能量额度已用完，请等待额度重置或选择其他服务商。',
    timeout: '模型未能及时响应，本次不会自动重试，请稍后再试。',
    provider: 'AI 服务商返回错误，请稍后重试。',
    notConfigured: '当前窗口无法使用 Anna AI，请在“服务商与模型”中选择其他服务商。',
    truncated: '回复在全部概念生成完成前被截断，请减少概念数量后重试。',
    storageNote: '项目会自动保存到你的 Anna 账户（APS）。',
    aiNote: '消耗你的 Anna 能量额度：每批一次调用，默认关闭深度思考。',
    providerName: 'Anna 账户（能量）',
  },
};

export const annaCopy = (locale?: AnnaLocale): AnnaCopy => (locale && /^zh/i.test(locale) ? COPY.zh : COPY.en);

export interface AnnaErrorClass {
  final: boolean;
  retryable: boolean;
  code: string;
  message: string;
}

/** Fail-closed classification: quota, permission, invalid request and timeout are final. */
export function classifyAnnaError(err: unknown, copy: AnnaCopy = COPY.en): AnnaErrorClass {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const explicit = (err as { code?: unknown } | null)?.code;
  const code = typeof explicit === 'string' && explicit ? explicit : (/APP_[A-Z_]+/.exec(raw)?.[0] ?? '');
  if (code === 'APP_QUOTA_EXCEEDED' || /quota|insufficient.*(cu|energy)/i.test(raw)) {
    return { final: true, retryable: false, code: 'APP_QUOTA_EXCEEDED', message: copy.quota };
  }
  if (code === 'APP_TIMEOUT' || /timeout|timed out|deadline/i.test(raw)) {
    return { final: true, retryable: false, code: 'APP_TIMEOUT', message: copy.timeout };
  }
  if (code === 'APP_INVALID_REQUEST' || code === 'APP_NOT_GRANTED' || /not_implemented|permission_denied|not_declared/i.test(raw)) {
    return { final: true, retryable: false, code: code || 'APP_INVALID_REQUEST', message: copy.notConfigured };
  }
  return { final: false, retryable: true, code: code || 'APP_PROVIDER_ERROR', message: copy.provider };
}

/** Some providers reject a system role; the caller folds it into the first user turn once. */
export const isSystemRoleError = (err: unknown): boolean => {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  return /system/i.test(raw) && /role|not supported|unsupported|invalid|must be/i.test(raw);
};

/** Builds the single stateless completion request sent to the host LLM. */
export function buildAnnaRequest(system: string, user: string, maxTokens: number, temperature: number | null): {
  systemPrompt: string;
  messages: Array<{ role: 'user'; content: string }>;
  maxTokens: number;
  temperature?: number;
  thinking: false;
} {
  const req: {
    systemPrompt: string;
    messages: Array<{ role: 'user'; content: string }>;
    maxTokens: number;
    temperature?: number;
    thinking: false;
  } = {
    systemPrompt: system,
    messages: [{ role: 'user', content: user }],
    maxTokens: clampMaxTokens(maxTokens),
    thinking: false,
  };
  if (temperature !== null && Number.isFinite(temperature)) req.temperature = temperature;
  return req;
}
