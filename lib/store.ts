// Local reminder storage (localStorage). v1 keeps everything on-device.

export interface Reminder {
  id: string;
  title: string;
  dueAt: string | null; // ISO 8601 string or null
  notes?: string;
  done: boolean;
  createdAt: string;
  notified?: boolean;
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
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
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

export function addReminder(input: { title: string; dueAt?: string | null; notes?: string }): Reminder {
  const all = loadReminders();
  const r: Reminder = {
    id: uid(),
    title: input.title,
    dueAt: input.dueAt || null,
    notes: input.notes,
    done: false,
    createdAt: new Date().toISOString(),
  };
  all.push(r);
  persist(all);
  notifyChanged();
  return r;
}

export function toggleReminder(id: string): Reminder[] {
  const all = loadReminders().map((r) => (r.id === id ? { ...r, done: !r.done } : r));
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
  const all = loadReminders().map((r) => (r.id === id ? { ...r, notified: true } : r));
  persist(all);
}
