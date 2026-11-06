import { afterEach, describe, expect, it, vi } from 'vitest';

const backend = vi.hoisted(() => ({
  records: new Map<string, string>(),
  beforeCompare: null as null | (() => void),
  comparisons: 0,
}));

vi.mock('@vercel/kv', () => ({
  createClient: () => ({
    get: async (key: string) => backend.records.get(key) ?? null,
    eval: async (_script: string, keys: string[], args: string[]) => {
      backend.comparisons++;
      backend.beforeCompare?.();
      const current = backend.records.get(keys[0]);
      if ((args[0] === '0' && current !== undefined) || (args[0] === '1' && current !== args[1])) return 0;
      if (args[2] === 'delete') backend.records.delete(keys[0]);
      else backend.records.set(keys[0], args[3]);
      return 1;
    },
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  backend.records.clear();
  backend.beforeCompare = null;
  backend.comparisons = 0;
});

describe('atomic JSON updates', () => {
  it('retries on conflict using the latest record and exact original bytes', async () => {
    vi.stubEnv('KV_REST_API_URL', 'https://kv.example');
    vi.stubEnv('KV_REST_API_TOKEN', 'fixture');
    const { sUpdate } = await import('../kv');
    backend.records.set('key', '{ "a": 1 }');
    backend.beforeCompare = () => {
      backend.beforeCompare = null;
      backend.records.set('key', '{"a":1,"other":2}');
    };
    await sUpdate<{ a: number; other?: number }>('key', (current) => ({ ...current!, a: current!.a + 1 }));
    expect(JSON.parse(backend.records.get('key')!)).toEqual({ a: 2, other: 2 });
    expect(backend.comparisons).toBe(2);
  });

  it('fails rather than overwriting after repeated contention', async () => {
    vi.stubEnv('KV_REST_API_URL', 'https://kv.example');
    vi.stubEnv('KV_REST_API_TOKEN', 'fixture');
    const { sUpdate } = await import('../kv');
    backend.records.set('key', '{"version":0}');
    backend.beforeCompare = () => backend.records.set('key', JSON.stringify({ version: backend.comparisons }));
    await expect(sUpdate<{ version: number }>('key', (current) => ({ version: current!.version + 1 }))).rejects.toThrow('Concurrent storage updates');
    expect(JSON.parse(backend.records.get('key')!)).toEqual({ version: 16 });
  });

  it('does not recreate a record deleted during an update', async () => {
    vi.stubEnv('KV_REST_API_URL', 'https://kv.example');
    vi.stubEnv('KV_REST_API_TOKEN', 'fixture');
    const { sUpdate } = await import('../kv');
    backend.records.set('key', '{"version":1}');
    backend.beforeCompare = () => { backend.beforeCompare = null; backend.records.delete('key'); };
    await expect(sUpdate<{ version: number }>('key', () => ({ version: 2 }))).rejects.toThrow('deleted during an update');
    expect(backend.records.has('key')).toBe(false);
  });
});
