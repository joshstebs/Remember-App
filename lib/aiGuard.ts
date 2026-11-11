// Paid AI routes reuse the sync ID as the app's existing capability credential.
// A self-minted ID is not enough: AI_ALLOWED_SYNC_IDS must name it. There is
// no separate account system. Limits and idempotency receipts live in the
// same KV store as sync. Receipts keep one model call per key so a retry
// does not bill again.

import { createHash, timingSafeEqual } from 'crypto';
import OpenAI from 'openai';
import { validRecordId } from './ids';
import {
  isStorageNotConfigured,
  sAcquireLease,
  sExpire,
  sGet,
  sGetEx,
  sReleaseLease,
  sSetEx,
  sUpdate,
  storageMissingResponse,
} from './kv';

export const AI_MAX_OUTPUT_TOKENS = 1024;
export const AI_TIMEOUT_MS = 20_000;
export const AI_MAX_BODY_CHARS = 150_000;

const WINDOW_MS = 10 * 60 * 1000;
const RECEIPT_OK_SECONDS = 24 * 60 * 60;
const RECEIPT_ERROR_SECONDS = 10 * 60;
const LEASE_SECONDS = 45;

const DEFAULT_DAILY_CAP = 200;
const DEFAULT_WINDOW_LIMIT = 40;
const DEFAULT_IP_WINDOW_LIMIT = 60;

interface SlotBucket {
  windowStart: number;
  count: number;
  grants: string[];
}

interface AiReceipt {
  state: 'pending' | 'done';
  until?: number;
  status?: number;
  body?: unknown;
}

export interface AiCall {
  release: () => Promise<void>;
  settle: (status: number, body: unknown) => Promise<void>;
}

export function aiJson(body: unknown, status = 200, extra?: Record<string, string>): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store', ...extra },
  });
}

export function aiAllowlistConfigured(): boolean {
  return aiAllowlist().length > 0;
}

function aiAllowlist(): string[] {
  return (process.env.AI_ALLOWED_SYNC_IDS || '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => validRecordId(item));
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function digest(value: string): string {
  return sha256(value).toString('hex').slice(0, 32);
}

export function syncIdAllowed(id: string): boolean {
  const allowed = aiAllowlist();
  if (!allowed.length) return false;
  const hashed = sha256(id);
  return allowed.some((item) => timingSafeEqual(hashed, sha256(item)));
}

export function clientIp(req: Request): string {
  const vercel = firstHop(req.headers.get('x-vercel-forwarded-for'));
  if (vercel) return vercel;
  const real = firstHop(req.headers.get('x-real-ip'));
  if (real) return real;
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const hops = forwarded.split(',').map((part) => part.trim()).filter(Boolean);
    const last = hops[hops.length - 1];
    if (last && !/[\s]/.test(last)) return last.slice(0, 80);
  }
  return 'unknown';
}

function firstHop(value: string | null): string | null {
  if (!value) return null;
  const hop = value.split(',')[0]?.trim() || '';
  if (!hop || /\s/.test(hop)) return null;
  return hop.slice(0, 80);
}

function boundedInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) return fallback;
  return value;
}

export function requireAiUser(req: Request): { ok: true; syncId: string } | { ok: false; response: Response } {
  const syncId = req.headers.get('x-remember-sync-id')?.trim() || '';
  if (!validRecordId(syncId)) return { ok: false, response: aiJson({ error: 'AI_SYNC_REQUIRED' }, 401) };
  if (!syncIdAllowed(syncId)) return { ok: false, response: aiJson({ error: 'AI_NOT_ALLOWED' }, 401) };
  return { ok: true, syncId };
}

export async function readJsonBody(req: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  const declared = Number(req.headers.get('content-length') || '0');
  if (Number.isFinite(declared) && declared > AI_MAX_BODY_CHARS) {
    return { ok: false, response: aiJson({ error: 'Request is too large.' }, 413) };
  }
  let raw = '';
  try {
    raw = await req.text();
  } catch {
    return { ok: false, response: aiJson({ error: 'Invalid request body.' }, 400) };
  }
  if (raw.length > AI_MAX_BODY_CHARS) {
    return { ok: false, response: aiJson({ error: 'Request is too large.' }, 413) };
  }
  try {
    return { ok: true, body: raw ? JSON.parse(raw) : {} };
  } catch {
    return { ok: false, response: aiJson({ error: 'Invalid request body.' }, 400) };
  }
}

export function readIdempotencyKey(req: Request): string | Response {
  const key = req.headers.get('idempotency-key')?.trim() || '';
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(key)) return aiJson({ error: 'Invalid idempotency key.' }, 400);
  return key;
}

export function createAiClient(apiKey: string): OpenAI {
  return new OpenAI({ apiKey, maxRetries: 0, timeout: AI_TIMEOUT_MS });
}

function replay(receipt: AiReceipt): Response | null {
  if (receipt.state !== 'done' || typeof receipt.status !== 'number') return null;
  return aiJson(receipt.body ?? { error: 'AI_REQUEST_FAILED' }, receipt.status);
}

/**
 * Reserve one model call for this sync ID, IP, and idempotency key.
 * A stored receipt is returned instead of calling the provider again.
 */
export async function claimAiCall(syncId: string, idempotencyKey: string, ip: string, route: 'chat' | 'advice'): Promise<AiCall | Response> {
  const userHash = digest(`user:${syncId}`);
  const keyHash = digest(`idem:${idempotencyKey}`);
  const dataKey = `remember:ai:receipt:${route}:${userHash}:${keyHash}`;
  const leaseKey = `remember:ai:lease:${route}:${userHash}:${keyHash}`;
  try {
    const existing = await sGetEx<AiReceipt>(dataKey);
    if (existing?.state === 'done') {
      const done = replay(existing);
      if (done) return done;
    }
    if (existing?.state === 'pending' && (existing.until || 0) > Date.now()) {
      return aiJson({ error: 'AI_IN_PROGRESS' }, 409, { 'Retry-After': '1' });
    }

    const token = crypto.randomUUID();
    if (!(await sAcquireLease(leaseKey, token, LEASE_SECONDS))) {
      const raced = await sGetEx<AiReceipt>(dataKey);
      if (raced?.state === 'done') {
        const done = replay(raced);
        if (done) return done;
      }
      return aiJson({ error: 'AI_IN_PROGRESS' }, 409, { 'Retry-After': '1' });
    }

    const release = async () => {
      try {
        await sReleaseLease(leaseKey, token);
      } catch {
        console.error('ai lease release failed');
      }
    };

    try {
      const raced = await sGetEx<AiReceipt>(dataKey);
      if (raced?.state === 'done') {
        await release();
        const done = replay(raced);
        if (done) return done;
      }
      const limited = await takeLimits(userHash, ip);
      if (limited) {
        await release();
        return limited;
      }
      await sSetEx(dataKey, { state: 'pending', until: Date.now() + LEASE_SECONDS * 1000 } satisfies AiReceipt, LEASE_SECONDS);
      return {
        release,
        settle: async (status: number, body: unknown) => {
          const ttl = status >= 200 && status < 300 ? RECEIPT_OK_SECONDS : RECEIPT_ERROR_SECONDS;
          await sSetEx(dataKey, { state: 'done', status, body } satisfies AiReceipt, ttl);
        },
      };
    } catch (error) {
      await release();
      throw error;
    }
  } catch (error) {
    if (isStorageNotConfigured(error)) return storageMissingResponse();
    console.error('ai guard failed');
    return aiJson({ error: 'AI_REQUEST_FAILED' }, 503);
  }
}

async function takeLimits(userHash: string, ip: string): Promise<Response | null> {
  const nonce = crypto.randomUUID();
  const day = new Date().toISOString().slice(0, 10);
  const dailyCap = boundedInt('AI_DAILY_CALL_CAP', DEFAULT_DAILY_CAP, 1, 5_000);
  const windowLimit = boundedInt('AI_WINDOW_LIMIT', DEFAULT_WINDOW_LIMIT, 1, 500);
  const ipLimit = boundedInt('AI_IP_WINDOW_LIMIT', DEFAULT_IP_WINDOW_LIMIT, 1, 1_000);
  const dayOk = await takeSlot(`remember:ai:day:${userHash}:${day}`, dailyCap, 48 * 60 * 60 * 1000, nonce, 48 * 60 * 60);
  if (!dayOk) return aiJson({ error: 'AI_DAILY_CAP' }, 429, { 'Retry-After': '3600' });
  const burstOk = await takeSlot(`remember:ai:burst:${userHash}`, windowLimit, WINDOW_MS, nonce, 20 * 60);
  if (!burstOk) return aiJson({ error: 'AI_RATE_LIMITED' }, 429, { 'Retry-After': '60' });
  const ipOk = await takeSlot(`remember:ai:ip:${digest(`ip:${ip}`)}`, ipLimit, WINDOW_MS, nonce, 20 * 60);
  if (!ipOk) return aiJson({ error: 'AI_RATE_LIMITED' }, 429, { 'Retry-After': '60' });
  return null;
}

async function takeSlot(key: string, limit: number, windowMs: number, nonce: string, ttlSeconds: number): Promise<boolean> {
  const now = Date.now();
  await sUpdate<SlotBucket>(key, (current) => {
    const fresh = !current || now - current.windowStart >= windowMs;
    const base: SlotBucket = fresh ? { windowStart: now, count: 0, grants: [] } : current;
    if (base.grants.includes(nonce)) return undefined;
    if (base.count >= limit) return undefined;
    return { windowStart: base.windowStart, count: base.count + 1, grants: [...base.grants, nonce].slice(-limit) };
  });
  try {
    await sExpire(key, ttlSeconds);
  } catch {
    /* The bucket timestamp still resets the window if expiry is unavailable. */
  }
  const after = await sGet<SlotBucket>(key);
  return !!after?.grants.includes(nonce);
}
