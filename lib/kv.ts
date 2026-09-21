// Server-side storage for sync + push subscriptions.
// Works with either:
//   - Vercel KV:            KV_REST_API_URL / KV_REST_API_TOKEN
//   - Upstash Redis (Vercel Marketplace): UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN
// Falls back to in-memory when nothing is configured (dev only — lost on redeploy).

import { createClient } from '@vercel/kv';
import type { Reminder } from './store';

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
  updatedAt: number;
  subscriptions: StoredSubscription[];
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

export function storageKind(): 'kv' | 'memory' {
  return getClient() ? 'kv' : 'memory';
}

export async function sGet<T>(key: string): Promise<T | null> {
  const kv = getClient();
  if (kv) return (await kv.get<T>(key)) ?? null;
  return (mem.get(key) as T) ?? null;
}

export async function sSet(key: string, value: unknown): Promise<void> {
  const kv = getClient();
  if (kv) {
    await kv.set(key, value);
    return;
  }
  mem.set(key, value);
}

export async function sDel(key: string): Promise<void> {
  const kv = getClient();
  if (kv) {
    await kv.del(key);
    return;
  }
  mem.delete(key);
}

export async function sKeys(pattern: string): Promise<string[]> {
  const kv = getClient();
  if (kv) return kv.keys(pattern);
  const re = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
  return [...mem.keys()].filter((k) => re.test(k));
}

export const syncKey = (id: string) => `remember:sync:${id}`;
export const deviceKey = (deviceId: string) => `remember:device:${deviceId}`;
export const notifiedKey = (id: string) => `remember:notified:${id}`;
