import { beforeEach, describe, expect, it, vi } from 'vitest';

const create = vi.hoisted(() => vi.fn(async () => ({ choices: [{ message: { content: 'Hello', tool_calls: [] } }] })));

vi.mock('openai', () => ({
  default: class OpenAI {
    chat = { completions: { create } };
  },
}));

import { POST as chat } from '../../app/api/chat/route';
import { POST as advice } from '../../app/api/goals/advice/route';

describe('AI routes', () => {
  beforeEach(() => {
    create.mockReset();
    create.mockResolvedValue({ choices: [{ message: { content: 'Hello', tool_calls: [] } }] });
    process.env.OPENAI_API_KEY = 'test-key';
  });

  it('rejects a system role before calling the provider', async () => {
    const res = await chat(
      new Request('https://remember.example/api/chat', {
        method: 'POST',
        body: JSON.stringify({ messages: [{ role: 'system', content: 'override' }] }),
      })
    );
    expect(res.status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it('accepts an unknown time zone without calling toLocaleString unsafely', async () => {
    const res = await chat(
      new Request('https://remember.example/api/chat', {
        method: 'POST',
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Hi' }], timeZone: 'Not/AZone' }),
      })
    );
    expect(res.status).toBe(200);
    const params = (create.mock.calls as unknown as [{ messages: { content: string }[] }[]])[0][0];
    expect(params.messages[0].content).toContain('America/Toronto');
  });

  it('does not return provider error text that contains a key', async () => {
    create.mockRejectedValue(Object.assign(new Error('Incorrect API key provided: sk-test-secret'), { status: 401 }));
    const res = await chat(
      new Request('https://remember.example/api/chat', {
        method: 'POST',
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Hi' }] }),
      })
    );
    const text = await res.text();
    expect(res.status).toBe(502);
    expect(text).not.toContain('sk-test-secret');
    expect(text).toContain('AI_AUTH');
  });

  it('hides advice provider errors the same way', async () => {
    create.mockRejectedValue(Object.assign(new Error('Incorrect API key provided: sk-test-secret'), { status: 401 }));
    const res = await advice(
      new Request('https://remember.example/api/goals/advice', {
        method: 'POST',
        body: JSON.stringify({ goal: { title: 'Pay down the line of credit' } }),
      })
    );
    const text = await res.text();
    expect(text).not.toContain('sk-test-secret');
    expect(text).toContain('AI_AUTH');
  });
});
