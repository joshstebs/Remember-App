// Remove this device's push subscriptions.

import { sGet, sSet, sDel, syncKey, deviceKey, type SyncRecord } from '@/lib/kv';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const { deviceId, syncId } = body || {};
  if (!deviceId) return Response.json({ error: 'Missing deviceId.' }, { status: 400 });
  const key = syncId ? syncKey(String(syncId)) : deviceKey(String(deviceId));
  const rec = await sGet<SyncRecord>(key);
  if (rec) {
    rec.subscriptions = rec.subscriptions.filter((s) => s.deviceId !== String(deviceId));
    if (!syncId && rec.subscriptions.length === 0) await sDel(key);
    else await sSet(key, rec);
  }
  return Response.json({ ok: true });
}
