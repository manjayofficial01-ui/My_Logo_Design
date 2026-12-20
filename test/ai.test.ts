import { describe, expect, it } from 'vitest';
import { pointInFace } from '../src/engine/region';
import { GRIDS } from '../src/grids/grids';
import { buildDocArrangement, stylesFromDoc } from '../src/model/document';
import { demoConcepts } from '../src/ai/demo';
import { extractJson, matches, parseConcepts, renderConcept, type Cond } from '../src/ai/concept';
import { buildPrompts } from '../src/ai/prompt';
import { complete, listModels, testModel, type Transport } from '../src/ai/providers';
import { DEFAULT_BASE, type AiSettings } from '../src/ai/types';

const settings = (patch: Partial<AiSettings> = {}): AiSettings => {
  const provider = patch.provider ?? 'openai';
  return {
    provider,
    apiKey: 'sk-test',
    baseUrl: DEFAULT_BASE[provider],
    model: 'gpt-4o-mini',
    temperature: 0.5,
    count: 3,
    context: false,
    ...patch,
  };
};

const fake = (status = 200): { transport: Transport; calls: Array<{ url: string; init?: RequestInit }> } => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const transport: Transport = async (url, init) => {
    calls.push({ url, init });
    const headers = new Headers(init?.headers);
    let body: unknown = {};
    if (url.includes('/models') && !url.includes(':generateContent')) body = { data: [{ id: 'b-model' }, { id: 'a-model' }] };
    else if (url.includes('anthropic')) body = { content: [{ type: 'text', text: 'hello' }] };
    else if (url.includes('generateContent')) body = { candidates: [{ content: { parts: [{ text: 'hello' }] } }] };
    else body = { choices: [{ message: { content: 'hello' } }] };
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-sent-auth': headers.get('authorization') ?? '', 'x-sent-key': headers.get('x-api-key') ?? headers.get('x-goog-api-key') ?? '' } });
  };
  return { transport, calls };
};

describe('providers', () => {
  it('OpenAI: bearer key, model list, JSON-mode chat completion', async () => {
    const f = fake();
    const s = settings();
    expect(await listModels(s, f.transport)).toEqual(['a-model', 'b-model']);
    expect(f.calls[0].url).toBe('https://api.openai.com/v1/models');
    expect(new Headers(f.calls[0].init?.headers).get('authorization')).toBe('Bearer sk-test');
    expect(await complete(s, 'sys', 'usr', f.transport)).toBe('hello');
    const call = f.calls[1];
    expect(call.url).toBe('https://api.openai.com/v1/chat/completions');
    const body = JSON.parse(String(call.init?.body));
    expect(body).toMatchObject({ model: 'gpt-4o-mini', temperature: 0.5, response_format: { type: 'json_object' } });
    expect(body.messages).toEqual([{ role: 'system', content: 'sys' }, { role: 'user', content: 'usr' }]);
  });

  it('leaves the temperature out when the user chose the model default', async () => {
    const f = fake();
    await complete(settings({ temperature: null }), 's', 'u', f.transport);
    expect('temperature' in JSON.parse(String(f.calls[0].init?.body))).toBe(false);
  });

  it('Anthropic: Messages API with browser-access header', async () => {
    const f = fake();
    const s = settings({ provider: 'anthropic', model: 'claude-3-5-haiku-latest' });
    expect(await complete(s, 'sys', 'usr', f.transport)).toBe('hello');
    const call = f.calls[0];
    expect(call.url).toBe('https://api.anthropic.com/v1/messages');
    const h = new Headers(call.init?.headers);
    expect(h.get('x-api-key')).toBe('sk-test');
    expect(h.get('anthropic-version')).toBe('2023-06-01');
    expect(h.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(JSON.parse(String(call.init?.body))).toMatchObject({ model: 'claude-3-5-haiku-latest', system: 'sys' });
    expect(await listModels(s, f.transport)).toEqual(['a-model', 'b-model']);
  });

  it('Gemini: generateContent with system instruction and JSON mime type', async () => {
    const f = fake();
    const s = settings({ provider: 'gemini', model: 'gemini-2.0-flash' });
    expect(await complete(s, 'sys', 'usr', f.transport)).toBe('hello');
    const call = f.calls[0];
    expect(call.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent');
    expect(new Headers(call.init?.headers).get('x-goog-api-key')).toBe('sk-test');
    expect(JSON.parse(String(call.init?.body))).toMatchObject({ systemInstruction: { parts: [{ text: 'sys' }] }, generationConfig: { responseMimeType: 'application/json' } });
  });

  it('custom and local providers use the OpenAI-compatible protocol on the given base URL', async () => {
    const f = fake();
    const custom = settings({ provider: 'custom', baseUrl: 'https://api.example.com/v1/' });
    await complete(custom, 's', 'u', f.transport);
    expect(f.calls[0].url).toBe('https://api.example.com/v1/chat/completions');
    expect('response_format' in JSON.parse(String(f.calls[0].init?.body))).toBe(false);
    const g = fake();
    await listModels(settings({ provider: 'local', apiKey: '' }), g.transport);
    expect(g.calls[0].url).toBe('http://localhost:11434/v1/models');
    expect(new Headers(g.calls[0].init?.headers).get('authorization')).toBeNull();
  });

  it('surfaces provider errors and network failures as readable messages', async () => {
    const f = fake(401);
    await expect(complete(settings(), 's', 'u', f.transport)).rejects.toMatchObject({ name: 'AiError', status: 401 });
    const down: Transport = async () => {
      throw new Error('Failed to fetch');
    };
    await expect(testModel(settings(), down)).rejects.toThrow(/Could not reach the provider/);
  });

  it('tests a model and reports the latency', async () => {
    const f = fake();
    const r = await testModel(settings(), f.transport);
    expect(r.reply).toBe('hello');
    expect(r.ms).toBeGreaterThanOrEqual(0);
  });
});

describe('prompt', () => {
  it('teaches the app vocabulary and carries the brief, hints and context', () => {
    const p = buildPrompts('A calm tea house mark', ['Minimal', 'Nature'], 4, { grids: ['square (10)'], colours: ['#171717'], shapes: 0 });
    expect(p.system).toContain('"concepts"');
    expect(p.system).toContain('hexagons');
    expect(p.user).toContain('Brief: A calm tea house mark');
    expect(p.user).toContain('Style hints: Minimal, Nature');
    expect(p.user).toContain('exactly 4 distinct concepts');
    expect(p.user).toContain('square (10)');
    expect(buildPrompts('x', [], 2, null).user).not.toContain('Smart context');
  });
});

describe('concept JSON', () => {
  it('extracts JSON from fences and prose', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! {"a":{"b":2}} done')).toEqual({ a: { b: 2 } });
    expect(extractJson('{"s":"he said \\"hi\\" {ok}"}')).toEqual({ s: 'he said "hi" {ok}' });
    expect(extractJson('no json here')).toBeNull();
  });

  it('parses concepts, clamps values and drops invalid ones', () => {
    const reply = JSON.stringify({
      concepts: [
        {
          name: 'Orbit',
          rationale: 'Rings.',
          background: '#FFFFFF',
          layers: [{ type: 'hexagons', density: 99 }],
          shapes: [{ kind: 'ellipse', cx: 500, cy: 500, rx: 380, ry: 380 }, { kind: 'rect', w: 'big' }, { kind: 'nope' }],
          fills: [{ color: '#ABCDEF', when: { ring: [500, 500, 120, 250] } }, { color: 'red', when: { circle: [500, 500, 120] } }, { when: {} }],
        },
        { name: 'Broken', layers: [] },
        'junk',
        { layers: [{ type: 'square', density: 10 }], fills: [{ color: '#171717', when: { rect: [0, 0, 100, 100] } }] },
      ],
    });
    const { concepts, dropped } = parseConcepts(reply);
    expect(concepts).toHaveLength(2);
    expect(dropped).toBe(2);
    expect(concepts[0].layers[0].density).toBe(GRIDS.hexagons.max);
    expect(concepts[0].shapes).toHaveLength(1);
    expect(concepts[0].background).toBe('#ffffff');
    // A colour-less rule is dropped; an invalid colour falls back to ink.
    expect(concepts[0].fills).toEqual([
      { color: '#abcdef', when: { ring: [500, 500, 120, 250] } },
      { color: '#171717', when: { circle: [500, 500, 120] } },
    ]);
    expect(concepts[1].name).toBe('Concept 2');
    expect(parseConcepts('nothing').concepts).toHaveLength(0);
  });

  it('evaluates every condition', () => {
    // Interior points, away from the boundaries where membership is a matter of convention.
    const c: Cond[] = [
      { circle: [500, 500, 100] },
      { ring: [500, 500, 100, 200] },
      { rect: [100, 100, 200, 50] },
      { angle: [500, 500, 0, 90] },
      { half: [0, 0, 1000, 0, 'right'] },
      { all: [{ circle: [500, 500, 300] }, { not: { circle: [500, 500, 100] } }] },
      { any: [{ rect: [0, 0, 10, 10] }, { circle: [500, 500, 50] }] },
    ];
    const at = (x: number, y: number) => c.map((w) => matches(w, { x, y }, []));
    //            circle ring rect angle(0→90 = right→down) half(y>0) all(any)   any
    expect(at(500, 500)).toEqual([true, false, false, true, true, false, true]);
    expect(at(500, 150)).toEqual([false, false, false, false, true, false, false]);
    expect(at(150, 120)).toEqual([false, false, true, false, true, false, false]);
    expect(at(600, 450)).toEqual([false, true, false, false, true, true, false]);
    expect(at(450, 600)).toEqual([false, true, false, false, true, true, false]);
    expect(at(550, 550)).toEqual([true, false, false, true, true, false, false]);
    expect(at(10, 700)).toEqual([false, false, false, false, true, false, false]);
  });

  it('renders a concept into a real document whose cells follow the rules', () => {
    const spec = {
      name: 'Rings',
      rationale: '',
      background: '#ffffff',
      layers: [{ type: 'square' as const, density: 10 }],
      shapes: [],
      fills: [
        { color: '#171717', when: { ring: [500, 500, 250, 400] as [number, number, number, number] } },
        { color: '#4f46e5', when: { circle: [500, 500, 150] as [number, number, number] } },
      ],
    };
    const doc = renderConcept(spec);
    expect(Object.keys(doc.fills).length).toBeGreaterThan(0);
    const arr = buildDocArrangement(doc);
    const styles = stylesFromDoc(doc, arr);
    const at = (x: number, y: number) => arr.faces.find((f) => pointInFace(arr, f, { x, y }));
    expect(styles.get(at(520, 520)!.id)?.fill).toBe('#4f46e5');
    // 341 units from the centre: inside the ink ring (250–400).
    expect(styles.get(at(530, 160)!.id)?.fill).toBe('#171717');
    expect(styles.has(at(50, 50)!.id)).toBe(false);
    expect(arr.faces.reduce((s, f) => s + f.area, 0)).toBeCloseTo(1_000_000, 4);
  });
});

describe('offline demo provider', () => {
  it('is deterministic and produces the requested number of valid concepts', () => {
    const a = demoConcepts('a calm tea house, flowers and steam', 4, null);
    const b = demoConcepts('a calm tea house, flowers and steam', 4, null);
    expect(a.map((c) => c.name)).toEqual(b.map((c) => c.name));
    expect(a).toHaveLength(4);
    expect(a[0].name).toMatch(/petal/i);
    for (const c of a) {
      const doc = renderConcept(c);
      expect(Object.keys(doc.fills).length).toBeGreaterThan(0);
    }
    expect(demoConcepts('tech startup', 2, { grids: ['hexagons (5)'], colours: ['#0ea5e9'], shapes: 0 })).toHaveLength(2);
    expect(demoConcepts('letter mark for a law firm', 3, null)[0].name).toMatch(/Monogram/);
  });
});
