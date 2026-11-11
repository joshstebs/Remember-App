import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enableSync } from '../sync';
import { idempotencyKeyFor, postAi } from '../aiClient';
import { agentReply } from '../chat';

describe('AI client retries', () => {
  beforeEach(() => {
    const local = new Map<string, string>();
    const session = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => local.set(key, value),
      removeItem: (key: string) => local.delete(key),
    });
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => session.get(key) ?? null,
      setItem: (key: string, value: string) => session.set(key, value),
      removeItem: (key: string) => session.delete(key),
    });
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    enableSync('allowed-sync-id-0001');
  });

  it('does not call the network when sync is off', async () => {
    localStorage.removeItem('remember.sync-id.v1');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await postAi('/api/chat', { messages: [{ role: 'user', content: 'Hi' }] });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'AI_SYNC_REQUIRED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reuses one idempotency key when a request is still in progress', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'AI_IN_PROGRESS' }), { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: { content: 'Hello', tool_calls: [] } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await postAi('/api/chat', { messages: [{ role: 'user', content: 'Hi' }] });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstKey = fetchMock.mock.calls[0][1].headers['Idempotency-Key'];
    const secondKey = fetchMock.mock.calls[1][1].headers['Idempotency-Key'];
    expect(firstKey).toBe(secondKey);
    expect(fetchMock.mock.calls[0][1].headers['X-Remember-Sync-Id']).toBe('allowed-sync-id-0001');
  });

  it('retries a dropped connection with the same key', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: { content: 'Hello', tool_calls: [] } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { reply } = await agentReply([], 'Hi');
    expect(reply).toBe('Hello');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1].headers['Idempotency-Key']).toBe(fetchMock.mock.calls[1][1].headers['Idempotency-Key']);
  });

  it('keeps the same key for a manual retry of the same payload', () => {
    const first = idempotencyKeyFor('chat:same');
    const second = idempotencyKeyFor('chat:same');
    expect(second).toBe(first);
    expect(idempotencyKeyFor('chat:same', true)).not.toBe(first);
  });
});
