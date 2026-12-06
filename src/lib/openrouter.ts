// Every model call goes through this file, so every call is timed, costed and logged.
import type { CallMeta } from '../types';
import { parseJSON, ValidationError } from './json';
import { directModel, getSettings, keyProvider } from './settings';

const ENDPOINT = { OpenRouter: 'https://openrouter.ai/api/v1', OpenAI: 'https://api.openai.com/v1' };
export const TIMEOUT_MS = 30_000;
export const STRICT_RETRY =
  '\n\nIMPORTANT: Your previous answer could not be used. Reply with ONLY one JSON object that matches the schema exactly. No markdown, no commentary.';

export type ApiErrorKind = 'nokey' | 'auth' | 'credit' | 'rate' | 'timeout' | 'network' | 'model' | 'server' | 'parse';

export class ApiError extends Error {
  kind: ApiErrorKind;
  raw?: string;
  constructor(message: string, kind: ApiErrorKind, raw?: string) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.raw = raw;
  }
}

// ---- Cost log (sessionStorage so a refresh keeps the session total) ----------
export interface CostEntry {
  photoName?: string;
  op: string;
  model: string;
  ms: number;
  cost: number | null;
  tokensIn: number | null;
  tokensOut: number | null;
  at: number;
}

const LOG_KEY = 'photogenic.costLog';
let log: CostEntry[] = loadLog();
const listeners = new Set<() => void>();

function loadLog(): CostEntry[] {
  try {
    return JSON.parse(sessionStorage.getItem(LOG_KEY) ?? '[]') as CostEntry[];
  } catch {
    return [];
  }
}

function emit() {
  listeners.forEach((fn) => fn());
}

function record(entry: CostEntry) {
  log = [...log, entry];
  try {
    sessionStorage.setItem(LOG_KEY, JSON.stringify(log));
  } catch {
    // ignore: in-memory log still works
  }
  emit();
}

export function getCostLog(): CostEntry[] {
  return log;
}

export function sessionTotal(entries: CostEntry[] = log): number | null {
  if (entries.some((e) => e.cost === null)) return null;
  return entries.reduce((sum, e) => sum + (e.cost ?? 0), 0);
}

export function subscribeCost(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function resetCostLog() {
  log = [];
  try {
    sessionStorage.removeItem(LOG_KEY);
  } catch {
    // ignore
  }
  emit();
}

// ---- Key -------------------------------------------------------------------------
export function getKey(): string {
  const stored = getSettings().apiKey.trim();
  if (stored) return stored;
  if (import.meta.env.DEV) return (import.meta.env.VITE_OPENROUTER_KEY ?? '').trim();
  return '';
}

export function hasKey(): boolean {
  return keyProvider(getKey()) !== null;
}

// ---- Requests --------------------------------------------------------------------
export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export interface ChatRequest {
  photoName?: string;
  op: string;
  system: string;
  user: string | ContentPart[];
  timeoutMs?: number;
}

interface OpenRouterReply {
  model?: string;
  error?: { message?: string };
  usage?: { cost?: number; prompt_tokens?: number; completion_tokens?: number };
  choices?: Array<{ message?: { content?: string | null } }>;
}

function requestSettings() {
  const key = getKey();
  if (!key) throw new ApiError('No API key yet. Open ⚙ Settings and paste your key.', 'nokey');
  const provider = keyProvider(key);
  if (!provider) throw new ApiError('Enter an OpenRouter key (sk-or-…) or an OpenAI project key (sk-proj-…) in Settings.', 'auth');
  const configured = getSettings().model;
  const direct = provider === 'OpenAI';
  const model = direct ? directModel(configured) : configured;
  if (direct && model.includes('/')) throw new ApiError('Choose an OpenAI vision model in Settings.', 'model');
  return { key, provider, model };
}

async function chatOnce(req: ChatRequest, extraSystem: string, settings: ReturnType<typeof requestSettings>): Promise<{ text: string; meta: CallMeta }> {
  const { key, provider, model } = settings;
  const controller = new AbortController();
  const timeoutMs = req.timeoutMs ?? TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();

  let response: Response;
  let data: OpenRouterReply;
  try {
    response = await fetch(`${ENDPOINT[provider]}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        ...(provider === 'OpenAI' ? {} : { temperature: 0.2, usage: { include: true } }),
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: req.system + extraSystem },
          { role: 'user', content: req.user },
        ],
      }),
    });
    data = (await response.json().catch(() => ({}))) as OpenRouterReply;
  } catch {
    if (controller.signal.aborted) {
      throw new ApiError(`The AI took too long to answer (over ${Math.round(timeoutMs / 1000)} seconds).`, 'timeout');
    }
    throw new ApiError(`Could not reach ${provider}. Check your connection and try again.`, 'network');
  } finally {
    clearTimeout(timer);
  }

  const ms = Math.round(performance.now() - started);
  if (!response.ok) {
    const msg = data.error?.message?.replace(/sk-[a-zA-Z0-9_-]+/g, '[redacted]') || response.statusText || `HTTP ${response.status}`;
    if (response.status === 401) throw new ApiError(`${provider} rejected the key. Check it in Settings.`, 'auth');
    if (response.status === 402) throw new ApiError(`This key is out of credit (${msg}).`, 'credit');
    if (response.status === 429) throw new ApiError(`Too many requests right now (${msg}). Wait a moment and retry.`, 'rate');
    if (response.status === 404 || (
      (response.status === 400 || response.status === 422) &&
      /invalid model|not a valid model|model (?:not found|is unavailable)|no endpoints found/i.test(msg)
    )) {
      throw new ApiError(`${provider} couldn't use ${model}. ${msg}`, 'model');
    }
    throw new ApiError(`${provider} error: ${msg}`, 'server');
  }

  const usage = data.usage ?? {};
  const usedModel = data.model || model;
  const cost = typeof usage.cost === 'number' ? usage.cost : null;
  record({
    op: req.op,
    photoName: req.photoName,
    model: usedModel,
    ms,
    cost,
    tokensIn: usage.prompt_tokens ?? null,
    tokensOut: usage.completion_tokens ?? null,
    at: Date.now(),
  });
  return { text: data.choices?.[0]?.message?.content ?? '', meta: { model: usedModel, ms, cost } };
}

/** JSON call with one automatic stricter retry. `validate` may throw ValidationError to trigger the retry. */
export async function chatJSON<T>(req: ChatRequest, validate: (raw: unknown) => T): Promise<{ value: T; meta: CallMeta }> {
  const settings = requestSettings();
  let lastText = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await chatOnce(req, attempt === 0 ? '' : STRICT_RETRY, settings);
    lastText = reply.text;
    try {
      return { value: validate(parseJSON(reply.text)), meta: reply.meta };
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
    }
  }
  throw new ApiError("Couldn't read the AI's answer.", 'parse', lastText);
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
