import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationError } from './json';
import { chatJSON, getCostLog, resetCostLog, sessionTotal, STRICT_RETRY } from './openrouter';
import { DEFAULT_MODEL, saveSettings } from './settings';

function reply(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, statusText: 'status', json: async () => body } as unknown as Response;
}
const okBody = (content: string, cost = 0.001) => ({
  model: DEFAULT_MODEL,
  choices: [{ message: { content } }],
  usage: { cost, prompt_tokens: 10, completion_tokens: 5 },
});
const req = { op: 'test', system: 'SYS', user: 'hello' };
const passthrough = (raw: unknown) => raw as { a: number };

beforeEach(() => {
  resetCostLog();
  saveSettings({ apiKey: 'sk-or-test' });
});

describe('chatJSON', () => {
  it('fails with kind nokey when no key is available', async () => {
    saveSettings({ apiKey: '' });
    vi.stubEnv('VITE_OPENROUTER_KEY', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(chatJSON(req, passthrough)).rejects.toMatchObject({ kind: 'nokey' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns validated JSON, sends auth/model/json mode, and records cost', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(okBody('{"a":1}', 0.002)));
    vi.stubGlobal('fetch', fetchMock);
    const res = await chatJSON(req, passthrough);
    expect(res.value).toEqual({ a: 1 });
    expect(res.meta).toMatchObject({ model: DEFAULT_MODEL, cost: 0.002 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer sk-or-test');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ model: DEFAULT_MODEL, temperature: 0.2, response_format: { type: 'json_object' }, usage: { include: true } });
    expect(body.messages).toEqual([{ role: 'system', content: 'SYS' }, { role: 'user', content: 'hello' }]);
    expect(getCostLog()).toHaveLength(1);
    expect(sessionTotal()).toBeCloseTo(0.002);
  });

  it.each([
    [401, 'auth'],
    [402, 'credit'],
    [429, 'rate'],
    [404, 'model'],
    [500, 'server'],
  ])('maps HTTP %i to kind %s', async (status, kind) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply({ error: { message: 'nope' } }, status)));
    await expect(chatJSON(req, passthrough)).rejects.toMatchObject({ kind });
  });

  it('treats an invalid model ID as a model error without retrying', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply({ error: { message: 'google/gemini-3.1 is not a valid model ID' } }, 400));
    vi.stubGlobal('fetch', fetchMock);
    await expect(chatJSON(req, passthrough)).rejects.toMatchObject({ kind: 'model' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries once with a stricter instruction when the JSON is unusable', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply(okBody('not json')))
      .mockResolvedValueOnce(reply(okBody('{"a":2}')));
    vi.stubGlobal('fetch', fetchMock);
    const res = await chatJSON(req, passthrough);
    expect(res.value).toEqual({ a: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(second.messages[0].content).toBe(`SYS${STRICT_RETRY}`);
    expect(getCostLog()).toHaveLength(2);
  });

  it('treats a validator ValidationError like bad JSON', async () => {
    const strict = (raw: unknown) => {
      if (!(raw as { a?: number }).a) throw new ValidationError('missing a');
      return raw as { a: number };
    };
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(reply(okBody('{"b":1}')))
      .mockResolvedValueOnce(reply(okBody('{"a":3}'))));
    await expect(chatJSON(req, strict)).resolves.toMatchObject({ value: { a: 3 } });
  });

  it('gives up after the retry with kind parse and the raw text', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(okBody('still bad'))));
    await expect(chatJSON(req, passthrough)).rejects.toMatchObject({ kind: 'parse', raw: 'still bad' });
  });

  it('times out with kind timeout', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    })));
    await expect(chatJSON({ ...req, timeoutMs: 20 }, passthrough)).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('reports network failures with kind network', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(chatJSON(req, passthrough)).rejects.toMatchObject({ kind: 'network' });
  });
});

it('sends OpenAI project keys only to OpenAI, with a direct model ID and no router options', async () => {
  saveSettings({ apiKey: 'sk-proj-example', model: 'openai/gpt-4.1-mini' });
  try {
    const fetchMock = vi.fn().mockResolvedValue(reply({
      choices: [{ message: { content: '{"a":1}' } }],
      usage: { prompt_tokens: 4, completion_tokens: 3 },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const image = { type: 'image_url' as const, image_url: { url: 'data:image/jpeg;base64,AA==' } };
    await chatJSON({ ...req, user: [image] }, passthrough);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer sk-proj-example');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('gpt-4.1-mini');
    expect(body.messages[1].content).toEqual([image]);
    expect(body).not.toHaveProperty('usage');
    expect(sessionTotal()).toBeNull();
    expect(localStorage.getItem('photogenic.settings')).not.toContain('sk-proj-example');
  } finally {
    saveSettings({ apiKey: '' });
  }
});

it('blocks unknown credentials and previously misfiled project keys before any network request', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('VITE_OPENROUTER_KEY', '');
  saveSettings({ apiKey: 'unrecognized-key' });
  await expect(chatJSON(req, passthrough)).rejects.toMatchObject({ kind: 'auth' });
  localStorage.setItem('photogenic.settings', JSON.stringify({ apiKey: 'sk-proj-old', model: DEFAULT_MODEL }));
  await expect(chatJSON(req, passthrough)).rejects.toMatchObject({ kind: 'nokey' });
  expect(fetchMock).not.toHaveBeenCalled();
});
