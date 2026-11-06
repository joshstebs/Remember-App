// Local reminder storage (localStorage). v1 keeps everything on-device.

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

export function loadReminders(): Reminder[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    // Migrate older reminders that lack updatedAt.
    return arr.map((r: any) => ({
      ...r,
      updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : r.createdAt || new Date().toISOString(),
    }));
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
  } catch {
    /* storage unavailable */
  }
  return all;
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
  const r: Reminder = {
    id: uid(),
    title: input.title,
    dueAt: input.dueAt || null,
    notes: input.notes,
    done: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    recurrence: input.recurrence || null,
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
