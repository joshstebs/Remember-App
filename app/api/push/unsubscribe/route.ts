// Remove push subscriptions. By default removes this device's own
// subscriptions; pass targetDeviceId to remove a different device's
// subscriptions (used by the device-management UI in PushBell).

import {
  sGet,
  sSet,
  sDel,
  syncKey,
  deviceKey,
  isStorageNotConfigured,
  storageMissingResponse,
  type SyncRecord,
} from '@/lib/kv';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const { deviceId, syncId, targetDeviceId } = body || {};
  if (!deviceId) return Response.json({ error: 'Missing deviceId.' }, { status: 400 });
  const target = String(targetDeviceId || deviceId);
  const key = syncId ? syncKey(String(syncId)) : deviceKey(String(deviceId));
  try {
    const rec = await sGet<SyncRecord>(key);
    if (rec) {
      rec.subscriptions = rec.subscriptions.filter((s) => s.deviceId !== target);
      if (!syncId && rec.subscriptions.length === 0) await sDel(key);
      else await sSet(key, rec);
    }
    return Response.json({ ok: true, removed: target });
  } catch (e) {
    if (isStorageNotConfigured(e)) return storageMissingResponse();
    throw e;
  }
}
