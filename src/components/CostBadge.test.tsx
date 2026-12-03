import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { chatJSON, resetCostLog } from '../lib/openrouter';
import { saveSettings } from '../lib/settings';
import { CostBadge } from './CostBadge';

beforeEach(() => {
  resetCostLog();
  saveSettings({ apiKey: 'sk-or-test' });
});

it('shows tokens next to time and cost in the breakdown', async () => {
  const body = { model: 'google/gemini-3.1-flash-lite', choices: [{ message: { content: '{"a":1}' } }], usage: { cost: 0.001, prompt_tokens: 10, completion_tokens: 5 } };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, statusText: 'ok', json: async () => body } as unknown as Response));
  await chatJSON({ op: 'test', system: 's', user: 'u' }, (raw) => raw);
  render(<CostBadge />);
  await userEvent.click(screen.getByRole('button', { name: /spent/i }));
  expect(screen.getByText(/15 tok/)).toBeInTheDocument();
});
