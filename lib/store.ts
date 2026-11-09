// Local reminder storage (localStorage). v1 keeps everything on-device.

import { noteStorageWrite } from './storageWrite';

export interface Reminder {
  id: string;
  title: string;
  dueAt: string | null; // ISO 8601 string or null
  notes?: string;
  done: boolean;
  createdAt: string;
  updatedAt: string; // ISO 8601 — bumped on every change (used by sync merge)
  notified?: boolean;
  recurrence?: 'daily' | 'weekly' | null;
}

const KEY = 'remember.reminders.v1';

function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function asReminder(raw: any): Reminder | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) return null;
  const createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : '1970-01-01T00:00:00.000Z';
  return {
    id: raw.id,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : 'Untitled',
    dueAt: typeof raw.dueAt === 'string' ? raw.dueAt : null,
    notes: typeof raw.notes === 'string' ? raw.notes : undefined,
    done: !!raw.done,
    createdAt,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : createdAt,
    notified: typeof raw.notified === 'boolean' ? raw.notified : undefined,
    recurrence: raw.recurrence === 'daily' || raw.recurrence === 'weekly' ? raw.recurrence : undefined,
  };
}

export function loadReminders(): Reminder[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.map(asReminder).filter((r): r is Reminder => !!r);
  } catch {
    return [];
  }
}

export function saveReminders(all: Reminder[]): Reminder[] {
  return persist(all);
}

function persist(all: Reminder[]): Reminder[] {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
    noteStorageWrite(true);
  } catch {
    noteStorageWrite(false);
  }
  return all;
}

const DUP_WINDOW_MS = 1500;

function recentDuplicate(all: Reminder[], title: string, dueAt: string | null, recurrence: Reminder['recurrence']): Reminder | null {
  const cutoff = Date.now() - DUP_WINDOW_MS;
  return (
    all.find((r) => {
      if (r.done || r.title !== title) return false;
      if ((r.dueAt || null) !== dueAt) return false;
      if ((r.recurrence || null) !== (recurrence || null)) return false;
      const created = new Date(r.createdAt).getTime();
      return !isNaN(created) && created >= cutoff;
    }) || null
  );
}

export function notifyChanged(): void {
  try {
    window.dispatchEvent(new Event('reminders-changed'));
  } catch {
    /* noop */
  }
}

export function addReminder(input: { title: string; dueAt?: string | null; notes?: string; recurrence?: 'daily' | 'weekly' | null }): Reminder {
  const all = loadReminders();
  const nowIso = new Date().toISOString();
  const title = input.title.trim();
  const dueAt = input.dueAt || null;
  const recurrence = input.recurrence || null;
  const dup = title ? recentDuplicate(all, title, dueAt, recurrence) : null;
  if (dup) return dup;
  const r: Reminder = {
    id: uid(),
    title: title || 'Untitled',
    dueAt,
    notes: input.notes,
    done: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    recurrence,
  };
  all.push(r);
  persist(all);
  notifyChanged();
  return r;
}

/** Merge a patch into an existing reminder (title/dueAt/notes/recurrence). Bumps updatedAt. */
export function updateReminder(
  id: string,
  patch: { title?: string; dueAt?: string | null; notes?: string; recurrence?: 'daily' | 'weekly' | null }
): Reminder[] {
  const nowIso = new Date().toISOString();
  const all = loadReminders().map((r) => {
    if (r.id !== id) return r;
    const next: Reminder = { ...r, updatedAt: nowIso };
    if (typeof patch.title === 'string' && patch.title.trim()) next.title = patch.title.trim();
    if (patch.dueAt !== undefined) {
      next.dueAt = patch.dueAt;
      if (patch.dueAt !== r.dueAt) next.notified = false;
    }
    if (patch.notes !== undefined) next.notes = patch.notes;
    if (patch.recurrence !== undefined) next.recurrence = patch.recurrence;
    return next;
  });
  persist(all);
  notifyChanged();
  return all;
}

/** Mark a reminder done. A second call leaves it done — it does not reopen the item. */
export function completeReminder(id: string): Reminder[] {
  const nowIso = new Date().toISOString();
  let changed = false;
  const all = loadReminders().map((r) => {
    if (r.id !== id || r.done) return r;
    changed = true;
    return { ...r, done: true, updatedAt: nowIso };
  });
  if (!changed) return all;
  persist(all);
  notifyChanged();
  return all;
}

export function restoreReminder(reminder: Reminder): Reminder[] {
  const all = loadReminders().filter((r) => r.id !== reminder.id);
  const restored: Reminder = { ...reminder, updatedAt: new Date().toISOString() };
  all.push(restored);
  persist(all);
  notifyChanged();
  return all;
}

export function toggleReminder(id: string): Reminder[] {
  const nowIso = new Date().toISOString();
  const all = loadReminders().map((r) => (r.id === id ? { ...r, done: !r.done, updatedAt: nowIso } : r));
  persist(all);
  notifyChanged();
  return all;
}

export function deleteReminder(id: string): Reminder[] {
  const all = loadReminders().filter((r) => r.id !== id);
  persist(all);
  notifyChanged();
  return all;
}

export function markNotified(id: string): void {
  const all = loadReminders().map((r) => (r.id === id ? { ...r, notified: true, updatedAt: new Date().toISOString() } : r));
  persist(all);
  notifyChanged();
}
