import type { Reminder } from './store';

export type ReminderListFilter = 'open' | 'overdue' | 'repeating' | 'done';

function haystack(r: Reminder): string {
  return `${r.title} ${r.notes || ''}`.toLowerCase();
}

export function sortOpenReminders(items: Reminder[], now = new Date()): Reminder[] {
  return [...items].sort((a, b) => {
    const aOver = !!a.dueAt && new Date(a.dueAt) < now;
    const bOver = !!b.dueAt && new Date(b.dueAt) < now;
    if (aOver !== bOver) return aOver ? -1 : 1;
    if (!a.dueAt && !b.dueAt) return 0;
    if (!a.dueAt) return 1;
    if (!b.dueAt) return -1;
    return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
  });
}

export function partitionReminders(
  items: Reminder[],
  opts: { query?: string; filter: ReminderListFilter; now?: Date }
): { open: Reminder[]; done: Reminder[] } {
  const now = opts.now ?? new Date();
  const q = (opts.query || '').trim().toLowerCase();
  const matches = (r: Reminder) => !q || haystack(r).includes(q);
  if (opts.filter === 'done') {
    return { open: [], done: items.filter((r) => r.done && matches(r)) };
  }
  const open = sortOpenReminders(
    items.filter((r) => {
      if (r.done || !matches(r)) return false;
      if (opts.filter === 'overdue') return !!r.dueAt && new Date(r.dueAt).getTime() < now.getTime();
      if (opts.filter === 'repeating') return r.recurrence === 'daily' || r.recurrence === 'weekly';
      return true;
    }),
    now
  );
  const done = opts.filter === 'open' ? items.filter((r) => r.done && matches(r)) : [];
  return { open, done };
}

/** Value for `<input type="datetime-local">` in the viewer's local zone. */
export function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function snoozeDueAt(preset: 'hour' | 'tomorrow', now = new Date()): string {
  if (preset === 'hour') return new Date(now.getTime() + 60 * 60 * 1000).toISOString();
  const d = new Date(now.getTime());
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.toISOString();
}

export function recurrenceLabel(recurrence: Reminder['recurrence']): string | null {
  if (recurrence === 'daily') return 'Repeats daily';
  if (recurrence === 'weekly') return 'Repeats weekly';
  return null;
}
