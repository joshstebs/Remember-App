// Register a push subscription. Stored under the sync ID when sync is on
// (so every device gets due-reminder pushes), otherwise under the device ID.

import { sUpdate, syncKey, deviceKey, storageKind, isStorageNotConfigured, storageMissingResponse, type SyncRecord, type StoredSubscription } from '@/lib/kv';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const { subscription, syncId, deviceId } = body || {};
  if (!subscription?.endpoint || !deviceId) {
    return Response.json({ error: 'Missing subscription or deviceId.' }, { status: 400 });
  }
  const key = syncId ? syncKey(String(syncId)) : deviceKey(String(deviceId));
  try {
    const entry: StoredSubscription = {
      deviceId: String(deviceId),
      subscription: { endpoint: subscription.endpoint, keys: subscription.keys },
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

