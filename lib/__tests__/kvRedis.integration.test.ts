import { createConnection } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';

// A minimal REST adapter sends the real Upstash client's commands to the
// isolated Redis service. This exercises the actual Lua script and concurrent
// compare-and-write behavior without production credentials or data.
function redis(command: unknown[]): Promise<string | number | null> {
  const parts = command.map((part) => Buffer.from(String(part)));
  const request = Buffer.concat([
    Buffer.from(`*${parts.length}\r\n`),
    ...parts.flatMap((part) => [Buffer.from(`$${part.length}\r\n`), part, Buffer.from('\r\n')]),
  ]);
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port: 6379 });
    const chunks: Buffer[] = [];
    socket.setTimeout(5000, () => socket.destroy(new Error('Redis test timed out')));
    socket.on('error', reject);
    socket.on('connect', () => socket.write(request));
    socket.on('data', (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const data = Buffer.concat(chunks);
      const end = data.indexOf('\r\n');
      if (end < 0) return;
      const type = data.toString('utf8', 0, 1);
      const header = data.toString('utf8', 1, end);
      if (type === '$') {
        const length = Number(header);
        if (length < 0) { socket.end(); resolve(null); return; }
        if (data.length < end + 2 + length + 2) return;
        socket.end(); resolve(data.toString('utf8', end + 2, end + 2 + length)); return;
      }
      socket.end();
      if (type === '-') reject(new Error(header));
      else resolve(type === ':' ? Number(header) : header);
    });
  });
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });

it.skipIf(process.env.REDIS_INTEGRATION !== '1')('preserves concurrent updates using real Redis Lua', async () => {
  vi.stubEnv('KV_REST_API_URL', 'https://kv.example');
  vi.stubEnv('KV_REST_API_TOKEN', 'fixture');
  const key = `test:remember:${crypto.randomUUID()}`;
  await redis(['SET', key, '{ "initial": true }']);
  let gets = 0;
  let release!: () => void;
  const bothRead = new Promise<void>((resolve) => { release = resolve; });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as unknown[];
    const pipelined = Array.isArray(body[0]);
    const command = (pipelined ? body[0] : body) as unknown[];
    const result = await redis(command);
    if (String(command[0]).toLowerCase() === 'get' && ++gets <= 2) {
      if (gets === 2) release();
      await bothRead;
    }
    const encoded = typeof result === 'string' ? Buffer.from(result).toString('base64') : result;
    return Response.json(pipelined ? [{ result: encoded }] : { result: encoded });
  }));
  try {
    const { sUpdate, sAcquireLease, sReleaseLease } = await import('../kv');
    type Record = { initial?: boolean; a?: boolean; b?: boolean };
    await Promise.all([
      sUpdate<Record>(key, (current) => ({ ...current, a: true })),
      sUpdate<Record>(key, (current) => ({ ...current, b: true })),
    ]);
    expect(JSON.parse(String(await redis(['GET', key])))).toEqual({ initial: true, a: true, b: true });
    const lease = key + ':lease';
    expect(await sAcquireLease(lease, 'owner-one', 60)).toBe(true);
    expect(await sAcquireLease(lease, 'owner-two', 60)).toBe(false);
    await sReleaseLease(lease, 'owner-two');
    expect(await sAcquireLease(lease, 'owner-two', 60)).toBe(false);
    await sReleaseLease(lease, 'owner-one');
    expect(await sAcquireLease(lease, 'owner-two', 60)).toBe(true);
    await sReleaseLease(lease, 'owner-one');
    expect(await sAcquireLease(lease, 'owner-three', 60)).toBe(false);
    await sReleaseLease(lease, 'owner-two');
  } finally {
    await redis(['DEL', key]);
  }
});
