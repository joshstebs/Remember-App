// Browser helper for paid AI routes. The sync ID already stored for
// cross-device sync is the credential. Retries reuse one idempotency key
// so a lost response does not start a second billed call.

import { getSyncId } from './sync';

const STORE = 'remember.ai-idem.v1';
const TEN_MINUTES = 10 * 60 * 1000;

interface SavedKey {
  key: string;
  at: number;
}

function hashScope(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function readStore(): Record<string, SavedKey> {
  try {
    const raw = sessionStorage.getItem(STORE);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function idempotencyKeyFor(scope: string, forceNew = false): string {
  const now = Date.now();
  const store = readStore();
  const previous = store[scope];
  const reusable =
    !forceNew &&
    previous &&
    typeof previous.key === 'string' &&
    /^[A-Za-z0-9_-]{16,80}$/.test(previous.key) &&
    now - previous.at < TEN_MINUTES;
  const key = reusable ? previous.key : crypto.randomUUID();
  store[scope] = { key, at: now };
  const entries = Object.entries(store)
    .filter(([, value]) => value && now - value.at < TEN_MINUTES)
    .slice(-30);
  try {
    sessionStorage.setItem(STORE, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* The in-memory key still covers this attempt and its immediate retries. */
  }
  return key;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function postAi(path: string, body: unknown, options?: { forceNew?: boolean }): Promise<Response> {
  const syncId = getSyncId();
  if (!syncId) {
    return Response.json({ error: 'AI_SYNC_REQUIRED' }, { status: 401, headers: { 'Cache-Control': 'private, no-store' } });
  }
  const key = idempotencyKeyFor(`${path}:${hashScope(JSON.stringify(body))}`, options?.forceNew === true);
  let networkTries = 0;
  let pendingTries = 0;
  let lastError: unknown;
  while (networkTries < 3 && pendingTries < 6) {
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
          'X-Remember-Sync-Id': syncId,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status === 409 && pendingTries < 5) {
        pendingTries += 1;
        await delay(400 * pendingTries);
        continue;
      }
      return res;
    } catch (error) {
      lastError = error;
      networkTries += 1;
      if (networkTries >= 3) break;
      await delay(300 * networkTries);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('AI_REQUEST_FAILED');
}
