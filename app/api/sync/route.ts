// Cross-device sync storage. No accounts: the sync ID in the request is the key.
// Server merges per-reminder by updatedAt; deletions win via tombstones.

import { sGet, sUpdate, sDel, syncKey, isStorageNotConfigured, storageMissingResponse, type SyncRecord } from '@/lib/kv';
import { validRecordId } from '@/lib/ids';

export const dynamic = 'force-dynamic';

function emptyRecord(): SyncRecord {
  return { reminders: [], deleted: {}, goals: [], deletedGoals: {}, updatedAt: 0, subscriptions: [] };
}

const tsOf = (r: any): number => {
  const t = new Date(r?.updatedAt || r?.createdAt).getTime();
  return isNaN(t) ? 0 : t;
};

function usableItem(item: any): item is { id: string } {
  return !!item && typeof item === 'object' && typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 128;
}

function merge(existing: SyncRecord, incoming: Partial<SyncRecord>): SyncRecord {
  const out: SyncRecord = {
    reminders: [...existing.reminders],
    deleted: { ...existing.deleted },
    goals: [...(existing.goals || [])],
    deletedGoals: { ...(existing.deletedGoals || {}) },
    updatedAt: Math.max(existing.updatedAt, incoming.updatedAt || 0),
    subscriptions: [...existing.subscriptions],
  };
  for (const [rid, ts] of Object.entries(incoming.deleted || {})) {
    if (!out.deleted[rid] || out.deleted[rid] < (ts as number)) out.deleted[rid] = ts as number;
  }
  const byId = new Map(out.reminders.map((r) => [r.id, r]));
  for (const r of incoming.reminders || []) {
    if (!usableItem(r)) continue;
    const dts = out.deleted[r.id] || 0;
    if (dts >= tsOf(r)) {
      // Ignore a stale upload; the final tombstone pass checks the stored version.
      continue;
    }
    const cur = byId.get(r.id);
    if (!cur || tsOf(r) > tsOf(cur)) byId.set(r.id, r);
  }
  for (const [rid, deletedAt] of Object.entries(out.deleted)) {
    const current = byId.get(rid);
    if (current && deletedAt >= tsOf(current)) byId.delete(rid);
  }
  out.reminders = [...byId.values()];

  // Goals merge mirrors reminders: tombstones win, otherwise newest updatedAt wins.
  for (const [gid, ts] of Object.entries(incoming.deletedGoals || {})) {
    if (!out.deletedGoals[gid] || out.deletedGoals[gid] < (ts as number)) out.deletedGoals[gid] = ts as number;
  }
  const gById = new Map(out.goals.map((g) => [g.id, g]));
  for (const g of incoming.goals || []) {
    if (!usableItem(g)) continue;
    const dts = out.deletedGoals[g.id] || 0;
    if (dts >= tsOf(g)) {
      continue;
    }
    const cur = gById.get(g.id);
    if (!cur || tsOf(g) > tsOf(cur)) gById.set(g.id, g);
  }
  for (const [gid, deletedAt] of Object.entries(out.deletedGoals)) {
    const current = gById.get(gid);
    if (current && deletedAt >= tsOf(current)) gById.delete(gid);
  }
  out.goals = [...gById.values()];
  return out;
}

const PRIVATE = { 'Cache-Control': 'no-store' };
const MAX_SYNC_JSON = 500_000;

export async function GET(req: Request) {
  const url = new URL(req.url);
  // Header avoids putting the capability in the URL. The query param stays so
  // copies of the app from before this change can still pull.
  const id = req.headers.get('x-remember-sync-id') || url.searchParams.get('id');
  if (!validRecordId(id)) return Response.json({ error: 'Missing id.' }, { status: 400 });
  try {
    const rec = await sGet<SyncRecord>(syncKey(id));
    if (!rec) return Response.json({ error: 'Not found.' }, { status: 404, headers: PRIVATE });
    const { subscriptions: _subscriptions, ...rest } = rec;
    return Response.json(rest, { headers: PRIVATE });
  } catch (e) {
    if (isStorageNotConfigured(e)) return storageMissingResponse();
    throw e;
  }
}

export async function PUT(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  if (!validRecordId(id)) return Response.json({ error: 'Missing id.' }, { status: 400 });
  if (!Array.isArray(body?.reminders)) return Response.json({ error: 'Missing reminders.' }, { status: 400 });
  const rough = JSON.stringify(body.reminders).length + JSON.stringify(body.goals || []).length;
  if (rough > MAX_SYNC_JSON || (Array.isArray(body.goals) && body.goals.length > 2000) || body.reminders.length > 2000) {
    return Response.json({ error: 'Sync upload is too large.' }, { status: 413 });
  }
  try {
    const key = syncKey(id);
    await sUpdate<SyncRecord>(key, (existing) => merge(existing || emptyRecord(), {
      reminders: body.reminders,
      deleted: body.deleted,
      // Goals are optional for older clients that only sync reminders.
      goals: Array.isArray(body.goals) ? body.goals : undefined,
      deletedGoals: body.deletedGoals,
      updatedAt: body.updatedAt,
    }));
    return Response.json({ ok: true });
  } catch (e) {
    if (isStorageNotConfigured(e)) return storageMissingResponse();
    throw e;
  }
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get('id');
  if (!validRecordId(id)) return Response.json({ error: 'Missing id.' }, { status: 400 });
  try {
    await sDel(syncKey(id));
    return Response.json({ ok: true });
  } catch (e) {
    if (isStorageNotConfigured(e)) return storageMissingResponse();
    throw e;
  }
}

