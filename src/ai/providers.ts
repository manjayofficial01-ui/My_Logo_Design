import { DEFAULT_BASE, type AiSettings } from './types';

/** fetch-compatible signature, so tests can inject a fake transport. */
export type Transport = (input: string, init?: RequestInit) => Promise<Response>;

export class AiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

const clean = (u: string): string => u.trim().replace(/\/+$/, '');

async function readError(res: Response): Promise<string> {
  let body = '';
  try {
    body = (await res.text()).replace(/\s+/g, ' ').slice(0, 400);
  } catch {
    body = '';
  }
  // Surface the provider's own message when it has one.
  const m = /"message"\s*:\s*"([^"]+)"/.exec(body);
  return `HTTP ${res.status}${m ? `: ${m[1]}` : body ? `: ${body}` : ''}`;
}

async function send(transport: Transport, url: string, init: RequestInit): Promise<any> {
  let res: Response;
  try {
    res = await transport(url, init);
  } catch (err) {
    const reason = err instanceof Error && err.message ? err.message : 'network error';
    throw new AiError(`Could not reach the provider (${reason}). Check the base URL, your connection and CORS. Local servers must allow browser requests (Ollama: set OLLAMA_ORIGINS=*).`);
  }
  if (!res.ok) throw new AiError(await readError(res), res.status);
  try {
    return await res.json();
  } catch {
    throw new AiError('The provider returned something that is not JSON.');
  }
}

const baseOf = (s: AiSettings): string => clean(s.baseUrl || DEFAULT_BASE[s.provider]);

function openAiHeaders(s: AiSettings): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  if (s.apiKey) h.authorization = `Bearer ${s.apiKey.trim()}`;
  return h;
}

const anthropicHeaders = (s: AiSettings): Record<string, string> => ({
  'content-type': 'application/json',
  'x-api-key': s.apiKey.trim(),
  'anthropic-version': '2023-06-01',
  'anthropic-dangerous-direct-browser-access': 'true',
});

const geminiHeaders = (s: AiSettings): Record<string, string> => (s.apiKey ? { 'x-goog-api-key': s.apiKey.trim() } : {});

const unique = (list: string[]): string[] => [...new Set(list.filter((m) => typeof m === 'string' && m.trim()))].sort();

/** Fetches the model list from the provider ("auto model fetch"). */
export async function listModels(s: AiSettings, transport: Transport = fetch): Promise<string[]> {
  const base = baseOf(s);
  switch (s.provider) {
    case 'demo':
      return ['demo'];
    case 'anna':
      return ['host'];
    case 'anthropic': {
      const json = await send(transport, `${base}/v1/models?limit=1000`, { headers: anthropicHeaders(s) });
      return unique((json?.data ?? []).map((m: { id?: string }) => m.id));
    }
    case 'gemini': {
      const json = await send(transport, `${base}/models?pageSize=1000`, { headers: geminiHeaders(s) });
      return unique(
        (json?.models ?? [])
          .filter((m: { supportedGenerationMethods?: string[] }) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
          .map((m: { name?: string }) => String(m.name ?? '').replace(/^models\//, '')),
      );
    }
    default: {
      const json = await send(transport, `${base}/models`, { headers: openAiHeaders(s) });
      return unique((json?.data ?? []).map((m: { id?: string }) => m.id));
    }
  }
}

const textOf = (v: unknown): string => {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map((part) => (typeof part === 'string' ? part : String((part as { text?: string })?.text ?? ''))).join('');
  return '';
};

/** One chat completion; returns the model's text. */
export async function complete(s: AiSettings, system: string, user: string, transport: Transport = fetch): Promise<string> {
  const base = baseOf(s);
  switch (s.provider) {
    case 'anna':
      throw new AiError('Anna AI is provided by the host, not a direct provider endpoint.');
    case 'anthropic': {
      const body: Record<string, unknown> = { model: s.model, max_tokens: 8192, system, messages: [{ role: 'user', content: user }] };
      if (s.temperature !== null) body.temperature = s.temperature;
      const json = await send(transport, `${base}/v1/messages`, { method: 'POST', headers: anthropicHeaders(s), body: JSON.stringify(body) });
      const text = (json?.content ?? []).filter((c: { type?: string }) => c.type === 'text').map((c: { text?: string }) => c.text).join('');
      if (!text) throw new AiError('The model returned no text.');
      return text;
    }
    case 'gemini': {
      const generationConfig: Record<string, unknown> = { responseMimeType: 'application/json' };
      if (s.temperature !== null) generationConfig.temperature = s.temperature;
      const body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig,
      };
      const json = await send(transport, `${base}/models/${encodeURIComponent(s.model)}:generateContent`, { method: 'POST', headers: geminiHeaders(s), body: JSON.stringify(body) });
      const text = (json?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('');
      if (!text) throw new AiError('The model returned no text.');
      return text;
    }
    default: {
      const body: Record<string, unknown> = {
        model: s.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      };
      if (s.temperature !== null) body.temperature = s.temperature;
      if (s.provider === 'openai') body.response_format = { type: 'json_object' };
      const json = await send(transport, `${base}/chat/completions`, { method: 'POST', headers: openAiHeaders(s), body: JSON.stringify(body) });
      const text = textOf(json?.choices?.[0]?.message?.content);
      if (!text) throw new AiError('The model returned no text.');
      return text;
    }
  }
}

/** Sends a tiny request so the user can verify the key, URL and model before generating. */
export async function testModel(s: AiSettings, transport: Transport = fetch): Promise<{ ms: number; reply: string }> {
  const t0 = performance.now();
  const reply = await complete({ ...s, temperature: null }, 'You are a connectivity check. Reply with exactly: OK', 'Reply with OK.', transport);
  return { ms: Math.round(performance.now() - t0), reply: reply.trim().slice(0, 60) };
}
