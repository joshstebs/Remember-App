// List the push devices registered under a sync ID (or device ID).
// Returns only deviceId + a tail of each endpoint — never full endpoints.

import { sGet, syncKey, deviceKey, isStorageNotConfigured, storageMissingResponse, type SyncRecord } from '@/lib/kv';
import { validRecordId } from '@/lib/ids';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const syncId = req.headers.get('x-remember-sync-id') || url.searchParams.get('syncId');
  const deviceId = url.searchParams.get('deviceId');
  if (syncId ? !validRecordId(syncId) : !validRecordId(deviceId)) {
    return Response.json({ error: 'Missing syncId or deviceId.' }, { status: 400 });
  }
  try {
    const key = syncId ? syncKey(syncId) : deviceKey(deviceId as string);
    const rec = await sGet<SyncRecord>(key);
    const devices = (rec?.subscriptions || []).map((s) => ({
      deviceId: s.deviceId,
      endpointTail: String(s.subscription?.endpoint || '').slice(-8),
    }));
    return Response.json({ ok: true, devices });
  } catch (e) {
    if (isStorageNotConfigured(e)) return storageMissingResponse();
    throw e;
  }
}
