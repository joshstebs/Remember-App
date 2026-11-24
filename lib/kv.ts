// Server-side storage for sync + push subscriptions.
// Works with either:
//   - Vercel KV:            KV_REST_API_URL / KV_REST_API_TOKEN
//   - Upstash Redis (Vercel Marketplace): UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN
// Falls back to in-memory when nothing is configured (dev only — lost on redeploy).

import { createClient } from '@vercel/kv';
import type { Reminder } from './store';
import type { Goal } from './goals';

export interface PushSubscriptionJSON {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface StoredSubscription {
  deviceId: string;
  subscription: PushSubscriptionJSON;
}

export interface SyncRecord {
  reminders: Reminder[];
  deleted: Record<string, number>;
  goals: Goal[];
  deletedGoals: Record<string, number>;
  updatedAt: number;
  subscriptions: StoredSubscription[];
}

/**
 * Thrown when server storage is accessed in production without any KV
 * backend configured. The in-memory fallback is a dev convenience only —
 * on Vercel each request may hit a fresh instance, so silently falling back
 * would lose sync data and push subscriptions.
 */
export class StorageNotConfiguredError extends Error {
  constructor() {
    super(
      'Server storage is not configured. Set one of these env var pairs in your hosting dashboard and redeploy: ' +
        'KV_REST_API_URL + KV_REST_API_TOKEN (Vercel KV), or ' +
        'UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN (Upstash Redis / Vercel Marketplace).'
    );
    this.name = 'StorageNotConfiguredError';
  }
}

export function isStorageNotConfigured(e: unknown): e is StorageNotConfiguredError {
  return e instanceof StorageNotConfiguredError;
}

/** Shared 503 response for API routes when storage isn't configured. */
export function storageMissingResponse(): Response {
  const detail = new StorageNotConfiguredError().message;
  return Response.json({ error: 'SYNC_STORAGE_MISSING', detail }, { status: 503 });
}

type KvClient = ReturnType<typeof createClient>;

let client: KvClient | null | undefined;
let rawClient: KvClient | null | undefined;

function getClient(): KvClient | null {
  if (client !== undefined) return client;
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  client = url && token ? createClient({ url, token }) : null;
  return client;
}

function getRawClient(): KvClient | null {
  if (rawClient !== undefined) return rawClient;
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  rawClient = url && token
    ? createClient({ url, token, automaticDeserialization: false, enableAutoPipelining: false, responseEncoding: 'base64' })
    : null;
  return rawClient;
}

const mem = new Map<string, unknown>();
const memoryLeases = new Map<string, { token: string; expiresAt: number }>();
const expiring = new Map<string, { value: unknown; expiresAt: number }>();

function requireStorage(): void {
  if (!getClient() && process.env.NODE_ENV === 'production') {
    throw new StorageNotConfiguredError();
  }
}

export function storageKind(): 'kv' | 'memory' {
  return getClient() ? 'kv' : 'memory';
}

export async function sGet<T>(key: string): Promise<T | null> {
  requireStorage();
  const kv = getClient();
  if (kv) return (await kv.get<T>(key)) ?? null;
  return (mem.get(key) as T) ?? null;
}

export async function sSet(key: string, value: unknown): Promise<void> {
  requireStorage();
  const kv = getClient();
  if (kv) {
    await kv.set(key, value);
    return;
  }
  mem.set(key, value);
}

// Compare the exact stored bytes, not re-serialized JSON: older writers may
// have used different whitespace or key ordering. The script is atomic.
const COMPARE_AND_WRITE = `
local current = redis.call('GET', KEYS[1])
if (ARGV[1] == '0' and current ~= false) or
   (ARGV[1] == '1' and current ~= ARGV[2]) then return 0 end
if ARGV[3] == 'delete' then redis.call('DEL', KEYS[1])
else redis.call('SET', KEYS[1], ARGV[4]) end
return 1
`;

/**
 * Atomically update a JSON record. The callback may be retried on conflict;
 * it must be pure and must not perform network requests or other side effects.
 * Returning undefined leaves the record unchanged; null deletes it.
 */
export async function sUpdate<T>(key: string, update: (current: T | null) => T | null | undefined): Promise<void> {
  requireStorage();
  const kv = getRawClient();
  if (!kv) {
    const current = mem.has(key) ? structuredClone(mem.get(key) as T) : null;
    const next = update(current);
    if (next === undefined) return;
    if (next === null) mem.delete(key);
    else mem.set(key, structuredClone(next));
    return;
  }
  let observedExisting = false;
  for (let attempt = 0; attempt < 16; attempt++) {
    const raw = await kv.get<string>(key);
    if (raw === null && observedExisting) {
      throw new Error('The record was deleted during an update; retry.');
    }
    if (raw !== null) observedExisting = true;
    const current = raw === null ? null : JSON.parse(raw) as T;
    const next = update(current);
    if (next === undefined) return;
    const written = await kv.eval<string[], number>(COMPARE_AND_WRITE, [key], [
      raw === null ? '0' : '1', raw ?? '', next === null ? 'delete' : 'set',
      next === null ? '' : JSON.stringify(next),
    ]);
    if (Number(written) === 1) return;
  }
  throw new Error('Concurrent storage updates prevented this operation; retry.');
}

/** Acquire an expiring, owner-token lease for work that must not overlap. */
export async function sAcquireLease(key: string, token: string, ttlSeconds: number): Promise<boolean> {
  requireStorage();
  const kv = getRawClient();
  if (kv) return (await kv.set(key, token, { nx: true, ex: ttlSeconds })) === 'OK';
  const previous = memoryLeases.get(key);
  if (previous && previous.expiresAt > Date.now()) return false;
  memoryLeases.set(key, { token, expiresAt: Date.now() + ttlSeconds * 1000 });
  return true;
}

/** Only the current owner can release a lease, even after it has expired. */
export async function sReleaseLease(key: string, token: string): Promise<void> {
  requireStorage();
  const kv = getRawClient();
  if (kv) {
    await kv.eval<string[], number>(
      "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0",
      [key],
      [token]
    );
    return;
  }
  if (memoryLeases.get(key)?.token === token) memoryLeases.delete(key);
}

/** Read a value written with sSetEx. Redis expiry is enforced by the store. */
export async function sGetEx<T>(key: string): Promise<T | null> {
  requireStorage();
  const kv = getClient();
  if (kv) return (await kv.get<T>(key)) ?? null;
  const hit = expiring.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    expiring.delete(key);
    return null;
  }
  return structuredClone(hit.value) as T;
}

/** Write a value that should disappear after ttlSeconds. */
export async function sSetEx(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  requireStorage();
  const kv = getClient();
  if (kv) {
    await kv.set(key, value, { ex: ttlSeconds });
    return;
  }
  expiring.set(key, { value: structuredClone(value), expiresAt: Date.now() + ttlSeconds * 1000 });
}

/** Best-effort TTL for keys maintained with sUpdate. Memory buckets expire via their own timestamps. */
export async function sExpire(key: string, ttlSeconds: number): Promise<void> {
  const kv = getClient();
  if (!kv) return;
  await kv.expire(key, ttlSeconds);
}

/** Drop dev-only memory so tests do not share rate-limit or sync fixtures. */
export function clearServerMemoryForTests(): void {
  mem.clear();
  memoryLeases.clear();
  expiring.clear();
  client = undefined;
  rawClient = undefined;
}

export async function sDel(key: string): Promise<void> {
  requireStorage();
  const kv = getClient();
  if (kv) {
    await kv.del(key);
    return;
  }
  mem.delete(key);
}

export async function sKeys(pattern: string): Promise<string[]> {
  requireStorage();
  const kv = getClient();
  if (kv) return kv.keys(pattern);
  const re = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
  return [...mem.keys()].filter((k) => re.test(k));
}

export const syncKey = (id: string) => `remember:sync:${id}`;
export const deviceKey = (deviceId: string) => `remember:device:${deviceId}`;
export const notifiedKey = (id: string) => `remember:notified:${id}`;

