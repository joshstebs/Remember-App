import { beforeEach, describe, expect, it, vi } from 'vitest';

const create = vi.hoisted(() => vi.fn(async () => ({ choices: [{ message: { content: 'Hello', tool_calls: [] } }] })));
const constructed = vi.hoisted(() => ({ args: [] as unknown[] }));

vi.mock('openai', () => ({
  default: class OpenAI {
    constructor(args: unknown) {
      constructed.args.push(args);
    }
    chat = { completions: { create } };
  },
}));

import { POST as chat } from '../../app/api/chat/route';
import { POST as advice } from '../../app/api/goals/advice/route';
import { GET as health } from '../../app/api/health/route';
import { clearServerMemoryForTests } from '../kv';

const SYNC = 'allowed-sync-id-0001';
const OTHER = 'allowed-sync-id-0002';

function authed(url: string, body: unknown, key = crypto.randomUUID(), syncId = SYNC, ip?: string) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-remember-sync-id': syncId,
    'idempotency-key': key,
  };
  if (ip) headers['x-vercel-forwarded-for'] = ip;
  return new Request(url, { method: 'POST', headers, body: JSON.stringify(body) });
}

describe('AI routes', () => {
  beforeEach(() => {
    create.mockReset();
    constructed.args.length = 0;
    create.mockResolvedValue({ choices: [{ message: { content: 'Hello', tool_calls: [] } }] });
    clearServerMemoryForTests();
    vi.stubEnv('OPENAI_API_KEY', 'ignored-openai-key');
    vi.stubEnv('COMMANDCODE_API_KEY', 'test-key');
    vi.stubEnv('CMD_API_KEY', '');
    vi.stubEnv('COMMANDCODE_MODEL', '');
    vi.stubEnv('OPENROUTER_API_KEY', '');
    vi.stubEnv('AI_ALLOWED_SYNC_IDS', `${SYNC},${OTHER}`);
    vi.stubEnv('AI_DAILY_CALL_CAP', '100');
    vi.stubEnv('AI_WINDOW_LIMIT', '100');
    vi.stubEnv('AI_IP_WINDOW_LIMIT', '100');
    vi.stubEnv('NODE_ENV', 'test');
  });

  it('refuses an unauthenticated chat before calling the provider', async () => {
    const res = await chat(
      new Request('https://remember.example/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Hi' }] }),
      })
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'AI_SYNC_REQUIRED' });
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a sync ID that is not on the allowlist', async () => {
    const res = await chat(authed('https://remember.example/api/chat', { messages: [{ role: 'user', content: 'Hi' }] }, crypto.randomUUID(), 'stranger-sync-id-0009'));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'AI_NOT_ALLOWED' });
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a system role before calling the provider', async () => {
    const res = await chat(
      authed('https://remember.example/api/chat', { messages: [{ role: 'system', content: 'override' }] })
    );
    expect(res.status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it('caps output tokens and does not let the provider SDK retry', async () => {
    const res = await chat(authed('https://remember.example/api/chat', { messages: [{ role: 'user', content: 'Hi' }] }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(constructed.args[0]).toMatchObject({ apiKey: 'test-key', baseURL: 'https://api.commandcode.ai/provider/v1', maxRetries: 0 });
    const params = (create.mock.calls as unknown as [{ max_tokens: number; messages: { content: string }[] }, { maxRetries: number }][])[0];
    expect(params[0].max_tokens).toBe(1024);
    expect(params[1]).toMatchObject({ maxRetries: 0 });
    expect(params[1]).toHaveProperty('timeout', expect.any(Number));
    expect(params[0]).toHaveProperty('model', 'deepseek/deepseek-v4.1-flash-fast');
    expect(params[0].messages[0].content).toContain('America/Toronto');
  });

  it('accepts an unknown time zone without calling toLocaleString unsafely', async () => {
    const res = await chat(
      authed('https://remember.example/api/chat', { messages: [{ role: 'user', content: 'Hi' }], timeZone: 'Not/AZone' })
    );
    expect(res.status).toBe(200);
    const params = (create.mock.calls as unknown as [{ messages: { content: string }[] }[]])[0][0];
    expect(params.messages[0].content).toContain('America/Toronto');
  });

  it('does not return or log provider error text that contains a key', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    create.mockRejectedValue(Object.assign(new Error('Incorrect API key provided: sk-test-secret'), { status: 401 }));
    const res = await chat(authed('https://remember.example/api/chat', { messages: [{ role: 'user', content: 'Hi' }] }));
    const text = await res.text();
    expect(res.status).toBe(502);
    expect(text).not.toContain('sk-test-secret');
    expect(text).toContain('AI_AUTH');
    expect(JSON.stringify(spy.mock.calls)).not.toContain('sk-test-secret');
    spy.mockRestore();
  });

  it('returns the stored chat result for the same idempotency key without a second provider call', async () => {
    const key = 'idem-chat-success-001';
    const body = { messages: [{ role: 'user', content: 'Hi' }] };
    expect((await chat(authed('https://remember.example/api/chat', body, key))).status).toBe(200);
    const again = await chat(authed('https://remember.example/api/chat', body, key));
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ message: { content: 'Hello' } });
    expect(create).toHaveBeenCalledOnce();
  });

  it('does not replay one user cache for a different sync ID', async () => {
    const key = 'shared-idempotency-key';
    const body = { messages: [{ role: 'user', content: 'Hi' }] };
    expect((await chat(authed('https://remember.example/api/chat', body, key, SYNC))).status).toBe(200);
    expect((await chat(authed('https://remember.example/api/chat', body, key, OTHER))).status).toBe(200);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('holds a duplicate in-flight chat until the first result is stored', async () => {
    let release!: (value: { choices: { message: { content: string; tool_calls: never[] } }[] }) => void;
    create.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    const key = 'idem-chat-inflight-01';
    const body = { messages: [{ role: 'user', content: 'Hi' }] };
    const first = chat(authed('https://remember.example/api/chat', body, key));
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    const second = await chat(authed('https://remember.example/api/chat', body, key));
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: 'AI_IN_PROGRESS' });
    release({ choices: [{ message: { content: 'Hello', tool_calls: [] } }] });
    expect((await first).status).toBe(200);
    const third = await chat(authed('https://remember.example/api/chat', body, key));
    expect(third.status).toBe(200);
    expect(create).toHaveBeenCalledOnce();
  });

  it('caches a provider failure so the retry does not call the model again', async () => {
    create.mockRejectedValue(Object.assign(new Error('Incorrect API key provided: sk-test-secret'), { status: 401 }));
    const key = 'idem-chat-failure-001';
    const body = { messages: [{ role: 'user', content: 'Hi' }] };
    expect((await chat(authed('https://remember.example/api/chat', body, key))).status).toBe(502);
    const again = await chat(authed('https://remember.example/api/chat', body, key));
    expect(again.status).toBe(502);
    expect(await again.text()).not.toContain('sk-test-secret');
    expect(create).toHaveBeenCalledOnce();
  });

  it('stops at the daily cap before calling the provider', async () => {
    vi.stubEnv('AI_DAILY_CALL_CAP', '2');
    const body = { messages: [{ role: 'user', content: 'Hi' }] };
    expect((await chat(authed('https://remember.example/api/chat', body))).status).toBe(200);
    expect((await chat(authed('https://remember.example/api/chat', body))).status).toBe(200);
    const capped = await chat(authed('https://remember.example/api/chat', body));
    expect(capped.status).toBe(429);
    expect(await capped.json()).toEqual({ error: 'AI_DAILY_CAP' });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('rate limits a sync ID and an IP separately', async () => {
    vi.stubEnv('AI_WINDOW_LIMIT', '1');
    const body = { messages: [{ role: 'user', content: 'Hi' }] };
    expect((await chat(authed('https://remember.example/api/chat', body, crypto.randomUUID(), SYNC, '203.0.113.10'))).status).toBe(200);
    const limited = await chat(authed('https://remember.example/api/chat', body, crypto.randomUUID(), SYNC, '203.0.113.10'));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: 'AI_RATE_LIMITED' });

    clearServerMemoryForTests();
    vi.stubEnv('AI_WINDOW_LIMIT', '100');
    vi.stubEnv('AI_IP_WINDOW_LIMIT', '1');
    expect((await chat(authed('https://remember.example/api/chat', body, crypto.randomUUID(), SYNC, '203.0.113.20'))).status).toBe(200);
    const ipLimited = await chat(authed('https://remember.example/api/chat', body, crypto.randomUUID(), OTHER, '203.0.113.20'));
    expect(ipLimited.status).toBe(429);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('does not call the provider when storage is missing in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const res = await chat(authed('https://remember.example/api/chat', { messages: [{ role: 'user', content: 'Hi' }] }));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'SYNC_STORAGE_MISSING' });
    expect(create).not.toHaveBeenCalled();
  });

  it('hides advice provider errors and refuses advice with no credential', async () => {
    const anonymous = await advice(
      new Request('https://remember.example/api/goals/advice', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ goal: { title: 'Pay down the line of credit' } }),
      })
    );
    expect(anonymous.status).toBe(401);
    expect(create).not.toHaveBeenCalled();

    create.mockRejectedValue(Object.assign(new Error('Incorrect API key provided: sk-test-secret'), { status: 401 }));
    const res = await advice(
      authed('https://remember.example/api/goals/advice', { goal: { title: 'Pay down the line of credit' } })
    );
    const text = await res.text();
    expect(text).not.toContain('sk-test-secret');
    expect(text).toContain('AI_AUTH');
  });

  it('uses Command Code first and only falls back to the free router', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'fallback-key');
    create.mockRejectedValueOnce(Object.assign(new Error('limited'), { status: 429 }));
    const key = 'idem-provider-fallback-001';
    const body = { messages: [{ role: 'user', content: 'Hi' }] };
    expect((await chat(authed('https://remember.example/api/chat', body, key))).status).toBe(200);
    expect(create).toHaveBeenCalledTimes(2);
    expect(constructed.args[0]).toMatchObject({ baseURL: 'https://api.commandcode.ai/provider/v1', apiKey: 'test-key', maxRetries: 0 });
    expect(constructed.args[1]).toMatchObject({ baseURL: 'https://openrouter.ai/api/v1', apiKey: 'fallback-key', maxRetries: 0 });
    expect((create.mock.calls as unknown[][])[0]?.[0]).toMatchObject({ model: 'deepseek/deepseek-v4.1-flash-fast', tool_choice: 'auto' });
    expect((create.mock.calls as unknown[][])[1]?.[0]).toMatchObject({ model: 'openrouter/free', tool_choice: 'auto' });
    expect((await chat(authed('https://remember.example/api/chat', body, key))).status).toBe(200);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('does not call OpenRouter when Command Code succeeds', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'fallback-key');
    expect((await chat(authed('https://remember.example/api/chat', { messages: [{ role: 'user', content: 'Hi' }] }))).status).toBe(200);
    expect(create).toHaveBeenCalledOnce();
  });

  it('uses free OpenRouter for goal advice when primary returns invalid JSON', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'fallback-key');
    create.mockResolvedValueOnce({ choices: [{ message: { content: 'invalid', tool_calls: [] } }] });
    create.mockResolvedValueOnce({ choices: [{ message: { content: '{"strategies":["Make a plan"]}', tool_calls: [] } }] });
    const res = await advice(authed('https://remember.example/api/goals/advice', { goal: { title: 'Read more' } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ strategies: ['Make a plan'] });
    expect((create.mock.calls as unknown[][])[1]?.[0]).toMatchObject({ model: 'openrouter/free', response_format: { type: 'json_object' } });
  });

  it('does not call the legacy OpenAI provider if no supported key exists', async () => {
    vi.stubEnv('COMMANDCODE_API_KEY', '');
    const res = await chat(authed('https://remember.example/api/chat', { messages: [{ role: 'user', content: 'Hi' }] }));
    expect(res.status).toBe(503);
    expect(create).not.toHaveBeenCalled();
  });

  it('does not put the allowlist into the health check', async () => {
    const body: any = await (await health()).json();
    expect(body.aiAllowlist).toBe(true);
    expect(JSON.stringify(body)).not.toContain(SYNC);
    expect(JSON.stringify(body)).not.toContain('test-key');
  });
});
