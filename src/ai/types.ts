import { GRID_LIST } from '../grids/grids';

export type ProviderKind = 'openai' | 'anthropic' | 'gemini' | 'custom' | 'local' | 'demo' | 'anna';

export interface AiSettings {
  provider: ProviderKind;
  apiKey: string;
  baseUrl: string;
  model: string;
  /** null leaves the model's default untouched (reasoning models reject other values). */
  temperature: number | null;
  /** Number of concepts to ask for. */
  count: number;
  /** Include the current design (grids, palette) in the prompt. */
  context: boolean;
}

export const PROVIDER_LABEL: Record<ProviderKind, string> = {
  openai: 'OpenAI',
  anthropic: 'Claude (Anthropic)',
  gemini: 'Google Gemini',
  custom: 'OpenAI-compatible',
  local: 'Local server',
  demo: 'Offline demo',
  anna: 'Anna account',
};

export const DEFAULT_BASE: Record<ProviderKind, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  custom: '',
  local: 'http://localhost:11434/v1',
  demo: '',
  anna: '',
};

export const DEFAULT_MODEL: Record<ProviderKind, string> = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-haiku-latest',
  gemini: 'gemini-2.0-flash',
  custom: '',
  local: 'llama3.1',
  demo: 'demo',
  anna: 'host',
};

/** Providers whose settings are a base URL plus an optional bearer key. */
export const isOpenAiCompatible = (p: ProviderKind): boolean => p === 'openai' || p === 'custom' || p === 'local';

/** The app's drawing vocabulary, in the exact form the model must use. */
export const CAPABILITY_TEXT = [
  'Grid types with their density range: ' + GRID_LIST.map((g) => `${g.type} ${g.min}-${g.max}`).join(', ') + '.',
  'Artboard: 1000 x 1000, origin top-left, y grows downwards, centre [500,500].',
].join('\n');

export const STYLE_HINTS = ['Minimal', 'Geometric', 'Bold', 'Symmetric', 'Letter mark', 'Nature', 'Tech', 'Retro', 'Playful', 'Luxurious'];

/** What the model is told about the design currently on the canvas. */
export interface DesignContext {
  grids: string[];
  colours: string[];
  shapes: number;
}
