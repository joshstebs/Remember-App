// Remove push subscriptions. By default removes this device's own
// subscriptions; pass targetDeviceId to remove a different device's
// subscriptions (used by the device-management UI in PushBell).

import {
  sUpdate,
  syncKey,
  deviceKey,
  isStorageNotConfigured,
  storageMissingResponse,
  type SyncRecord,
} from '@/lib/kv';
import { validRecordId } from '@/lib/ids';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const { deviceId, syncId, targetDeviceId } = body || {};
  if (!validRecordId(deviceId)) return Response.json({ error: 'Missing deviceId.' }, { status: 400 });
  if (syncId && !validRecordId(syncId)) return Response.json({ error: 'Invalid sync id.' }, { status: 400 });
  const target = validRecordId(targetDeviceId) ? targetDeviceId : deviceId;
  const key = syncId ? syncKey(String(syncId)) : deviceKey(String(deviceId));
  try {
    await sUpdate<SyncRecord>(key, (rec) => {
      if (!rec) return undefined;
      const subscriptions = rec.subscriptions.filter((s) => s.deviceId !== target);
      if (!syncId && subscriptions.length === 0) return null;
      return { ...rec, subscriptions };
    });
    return Response.json({ ok: true, removed: target });
  } catch (e) {
    if (isStorageNotConfigured(e)) return storageMissingResponse();
    throw e;
  }
}

