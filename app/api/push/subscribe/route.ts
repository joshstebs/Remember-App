// Register a push subscription. Stored under the sync ID when sync is on
// (so every device gets due-reminder pushes), otherwise under the device ID.

import { sUpdate, syncKey, deviceKey, storageKind, isStorageNotConfigured, storageMissingResponse, type SyncRecord, type StoredSubscription } from '@/lib/kv';
import { validRecordId } from '@/lib/ids';
import { isSafePushEndpoint } from '@/lib/pushEndpoint';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const { subscription, syncId, deviceId } = body || {};
  if (!isSafePushEndpoint(subscription?.endpoint) || !validRecordId(deviceId)) {
    return Response.json({ error: 'Missing subscription or deviceId.' }, { status: 400 });
  }
  if (syncId && !validRecordId(syncId)) return Response.json({ error: 'Invalid sync id.' }, { status: 400 });
  const keys = subscription.keys || {};
  if (typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string' || !keys.p256dh || !keys.auth) {
    return Response.json({ error: 'Missing subscription keys.' }, { status: 400 });
  }
  const key = syncId ? syncKey(String(syncId)) : deviceKey(String(deviceId));
  try {
    const entry: StoredSubscription = {
      deviceId: String(deviceId),
      subscription: { endpoint: subscription.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
    };
    await sUpdate<SyncRecord>(key, (current) => {
      const rec = current || { reminders: [], deleted: {}, goals: [], deletedGoals: {}, updatedAt: 0, subscriptions: [] };
      return {
        ...rec,
        subscriptions: [...rec.subscriptions.filter((s) => s.subscription.endpoint !== entry.subscription.endpoint), entry],
      };
    });
    return Response.json({ ok: true, storage: storageKind() });
  } catch (e) {
    if (isStorageNotConfigured(e)) return storageMissingResponse();
    throw e;
  }
}

