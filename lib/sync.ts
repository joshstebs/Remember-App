// Cross-device sync via the server API (backed by Vercel KV when configured).
// No accounts: devices share a random sync ID. Deletions are tracked with
// tombstones so a delete on one device isn't resurrected by another.

import { loadReminders, restoreReminder, saveReminders, notifyChanged, type Reminder } from './store';
import {
  loadGoals,
  saveGoals,
  notifyGoalsChanged,
  loadGoalDeletions,
  setGoalDeletions,
  type Goal,
} from './goals';

const SYNC_KEY = 'remember.sync-id.v1';
const DELETED_KEY = 'remember.deleted.v1';

export interface SyncPayload {
  reminders: Reminder[];
  deleted: Record<string, number>; // reminder id -> deletedAt (ms)
  goals: Goal[];
  deletedGoals: Record<string, number>; // goal id -> deletedAt (ms)
  updatedAt: number;
}

export function getSyncId(): string | null {
  try {
    return localStorage.getItem(SYNC_KEY);
  } catch {
    return null;
  }
}

export function enableSync(id?: string): string {
  const sid = (id || '').trim() || crypto.randomUUID();
  try {
    localStorage.setItem(SYNC_KEY, sid);
  } catch {
    /* noop */
  }
  return sid;
}

export function disableSync(): void {
  try {
    localStorage.removeItem(SYNC_KEY);
  } catch {
    /* noop */
  }
}

function loadDeleted(): Record<string, number> {
  try {
    const raw = localStorage.getItem(DELETED_KEY);
    const o = raw ? JSON.parse(raw) : {};
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
}

function saveDeleted(d: Record<string, number>): void {
  try {
    localStorage.setItem(DELETED_KEY, JSON.stringify(d));
  } catch {
    /* noop */
  }
}

export function recordDeletion(id: string): void {
  const d = loadDeleted();
  d[id] = Date.now();
  saveDeleted(d);
}

export function forgetDeletion(id: string): void {
  const d = loadDeleted();
  if (!(id in d)) return;
  delete d[id];
  saveDeleted(d);
}

/** Put a deleted reminder back and drop its local tombstone. The restored copy is newer, so sync keeps it. */
export function undoReminderDelete(reminder: Reminder): void {
  forgetDeletion(reminder.id);
  restoreReminder(reminder);
}

const tsOf = (r: { updatedAt?: string; createdAt?: string }): number => {
  const t = new Date(r.updatedAt || r.createdAt || 0).getTime();
  return isNaN(t) ? 0 : t;
};

function mergeRemote(remote: SyncPayload): void {
  const deleted = loadDeleted();
  for (const [rid, ts] of Object.entries(remote.deleted || {})) {
    if (!deleted[rid] || deleted[rid] < ts) deleted[rid] = ts;
  }
  const map = new Map<string, Reminder>();
  for (const r of loadReminders()) map.set(r.id, r);
  for (const [rid, dts] of Object.entries(deleted)) {
    const cur = map.get(rid);
    if (cur && dts >= tsOf(cur)) map.delete(rid);
  }
  for (const r of remote.reminders || []) {
    if ((deleted[r.id] || 0) >= tsOf(r)) continue;
    const cur = map.get(r.id);
    if (!cur || tsOf(r) > tsOf(cur)) map.set(r.id, r);
  }
  saveReminders([...map.values()]);
  saveDeleted(deleted);

  // Goals merge mirrors the reminders merge (updatedAt wins, tombstones win).
  const deletedGoals = loadGoalDeletions();
  for (const [gid, ts] of Object.entries(remote.deletedGoals || {})) {
    if (!deletedGoals[gid] || deletedGoals[gid] < ts) deletedGoals[gid] = ts;
  }
  const gmap = new Map<string, Goal>();
  for (const g of loadGoals()) gmap.set(g.id, g);
  for (const [gid, dts] of Object.entries(deletedGoals)) {
    const cur = gmap.get(gid);
    if (cur && dts >= tsOf(cur)) gmap.delete(gid);
  }
  for (const g of remote.goals || []) {
    if ((deletedGoals[g.id] || 0) >= tsOf(g)) continue;
    const cur = gmap.get(g.id);
    if (!cur || tsOf(g) > tsOf(cur)) gmap.set(g.id, g);
  }
  saveGoals([...gmap.values()]);
  setGoalDeletions(deletedGoals);
  notifyChanged();
  notifyGoalsChanged();
}

/** Upload local state to the server. Fire-and-forget safe. */
let uploadQueue: Promise<unknown> = Promise.resolve();

export function pushSync(): Promise<boolean> {
  const id = getSyncId();
  const task = uploadQueue.then(() => uploadSync(id));
  uploadQueue = task.catch(() => false);
  return task;
}

async function uploadSync(id: string | null): Promise<boolean> {
  if (!id || id !== getSyncId()) return false;
  try {
    const payload: SyncPayload = {
      reminders: loadReminders(),
      deleted: loadDeleted(),
      goals: loadGoals(),
      deletedGoals: loadGoalDeletions(),
      updatedAt: Date.now(),
    };
    const res = await fetch('/api/sync', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...payload }),
      signal: AbortSignal.timeout(15000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Download server state and merge into local. Returns false on network/server error. */
export async function pullSync(): Promise<boolean> {
  const id = getSyncId();
  if (!id) return false;
  try {
    const res = await fetch('/api/sync', {
      headers: { 'X-Remember-Sync-Id': id },
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 404) return true; // nothing stored yet
    if (!res.ok) return false;
    const remote = (await res.json()) as SyncPayload;
    if (getSyncId() !== id) return false;
    mergeRemote(remote);
    return true;
  } catch {
    return false;
  }
}
