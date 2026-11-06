import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });

it('sends exact JSON and compare-and-write arguments through the real KV client', async () => {
  vi.stubEnv('KV_REST_API_URL', 'https://kv.example');
  vi.stubEnv('KV_REST_API_TOKEN', 'fixture');
  let stored: string | null = '{ "value": 1 }';
  const commands: unknown[][] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as any[];
    const pipelined = Array.isArray(body[0]);
    const command = pipelined ? body[0] : body;
    const reply = (result: unknown) => Response.json(pipelined ? [{ result }] : { result });
    commands.push(command);
    if (String(command[0]).toLowerCase() === 'get') {
      return reply(stored === null ? null : Buffer.from(stored).toString('base64'));
    }
    expect(String(command[0]).toLowerCase()).toBe('eval');
    const [, script, keyCount, key, exists, expected, action, value] = command;
    expect(script).toContain("redis.call('GET', KEYS[1])");
    expect(keyCount).toBe(1);
    expect(key).toBe('fixture');
    if ((exists === '0' && stored !== null) || (exists === '1' && stored !== expected)) {
      return reply(0);
    }
    stored = action === 'delete' ? null : value;
    return reply(1);
  }));
  const { sUpdate } = await import('../kv');
  await sUpdate<{ value: number }>('fixture', (record) => ({ value: record!.value + 1 }));
  expect(stored).toBe('{"value":2}');
  expect(commands).toHaveLength(2);
  expect(commands[1][5]).toBe('{ "value": 1 }');
});
