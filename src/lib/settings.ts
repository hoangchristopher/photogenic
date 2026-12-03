export const DEFAULT_MODEL = 'google/gemini-3.1-flash-lite';
export const MODEL_OPTIONS = [DEFAULT_MODEL, 'google/gemini-3-flash-preview', 'openai/gpt-4.1-mini'] as const;
export const OPENAI_MODEL = 'gpt-4.1-mini';

export function keyProvider(key: string): 'OpenAI' | 'OpenRouter' | null {
  if (key.trim().startsWith('sk-proj-')) return 'OpenAI';
  if (key.trim().startsWith('sk-or-')) return 'OpenRouter';
  return null;
}

// Direct OpenAI credentials are entered by the user for this page only.
let directSettings: Settings | null = null;

export function directModel(model: string) {
  return model.replace(/^openai\//, '').trim();
}

const RETIRED_MODEL = 'google/gemini-2.5-flash';

function currentModel(model: string): string {
  const id = model.trim();
  return !id || id === RETIRED_MODEL ? DEFAULT_MODEL : id;
}

export interface Settings {
  apiKey: string;
  model: string;
}

const KEY = 'photogenic.settings';
const DEFAULTS: Settings = { apiKey: '', model: DEFAULT_MODEL };

export function getSettings(): Settings {
  if (directSettings) return { ...directSettings };
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const settings = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
      // Earlier versions may have saved an OpenAI key under the OpenRouter label.
      // Require fresh entry before sending to a different service.
      if (keyProvider(settings.apiKey) === 'OpenAI') {
        settings.apiKey = '';
        localStorage.setItem(KEY, JSON.stringify(settings));
      }
      return { apiKey: settings.apiKey, model: currentModel(settings.model) };
    }
  } catch {
    // storage blocked or corrupted: use defaults
  }
  return { ...DEFAULTS };
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...getSettings(), ...patch };
  next.model = currentModel(next.model);
  directSettings = keyProvider(next.apiKey) === 'OpenAI' ? next : null;
  try {
    localStorage.setItem(KEY, JSON.stringify(directSettings ? { ...next, apiKey: '' } : next));
  } catch {
    // storage blocked: settings last only for this page load
  }
  return next;
}
