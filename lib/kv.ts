// Server-side storage for sync + push subscriptions.
// Uses Vercel KV (Upstash) when KV_REST_API_URL / KV_REST_API_TOKEN are set.
// Otherwise falls back to in-memory (dev only — data is lost on redeploy).

import { kv as vercelKv } from '@vercel/kv';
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

const useKv = !!process.env.KV_REST_API_URL && !!process.env.KV_REST_API_TOKEN;
const mem = new Map<string, unknown>();

export const storageKind = useKv ? 'kv' : 'memory';

export async function sGet<T>(key: string): Promise<T | null> {
  if (useKv) {
    const v = await vercelKv.get<T>(key);
    return v ?? null;
  }
  return (mem.get(key) as T) ?? null;
}

export async function sSet(key: string, value: unknown): Promise<void> {
  if (useKv) {
    await vercelKv.set(key, value);
    return;
  }
  mem.set(key, value);
}

export async function sDel(key: string): Promise<void> {
  if (useKv) {
    await vercelKv.del(key);
    return;
  }
  mem.delete(key);
}

export async function sKeys(pattern: string): Promise<string[]> {
  if (useKv) return vercelKv.keys(pattern);
  const re = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
  return [...mem.keys()].filter((k) => re.test(k));
}

export const syncKey = (id: string) => `remember:sync:${id}`;
export const deviceKey = (deviceId: string) => `remember:device:${deviceId}`;
export const notifiedKey = (id: string) => `remember:notified:${id}`;
