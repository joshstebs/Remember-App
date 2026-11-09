// Send a test push to this device's subscriptions.

import { sGet, syncKey, deviceKey, isStorageNotConfigured, storageMissingResponse, type SyncRecord } from '@/lib/kv';
import { validRecordId } from '@/lib/ids';
import { isSafePushEndpoint } from '@/lib/pushEndpoint';
import { getWebPush } from '@/lib/webpush';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const wp = getWebPush();
  if (!wp) return Response.json({ error: 'Push not configured (VAPID keys missing).' }, { status: 503 });
  let body: any;
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const { deviceId, syncId } = body || {};
  if (syncId ? !validRecordId(syncId) : !validRecordId(deviceId)) {
    return Response.json({ error: 'Missing sync id or device id.' }, { status: 400 });
  }
  const key = syncId ? syncKey(syncId) : deviceKey(deviceId);
  try {
    const rec = await sGet<SyncRecord>(key);
    const subs = (rec?.subscriptions || []).filter(
      (s) => (!deviceId || s.deviceId === String(deviceId)) && isSafePushEndpoint(s.subscription?.endpoint)
    );
    if (!subs.length) return Response.json({ error: 'No subscriptions found.' }, { status: 404 });
    let sent = 0;
    for (const s of subs) {
      try {
        await wp.sendNotification(
          s.subscription as any,
          JSON.stringify({ title: 'Remember', body: 'Push notifications are working. 🔔', url: '/' })
        );
        sent++;
      } catch {
        /* ignore per-subscription failures */
      }
    }
    return Response.json({ ok: true, sent });
  } catch (e) {
    if (isStorageNotConfigured(e)) return storageMissingResponse();
    throw e;
  }
}
