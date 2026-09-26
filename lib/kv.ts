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

function getClient(): KvClient | null {
  if (client !== undefined) return client;
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  client = url && token ? createClient({ url, token }) : null;
  return client;
}

const mem = new Map<string, unknown>();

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
