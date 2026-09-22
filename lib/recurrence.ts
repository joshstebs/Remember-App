// Pure recurrence helpers for repeating reminders.

export type Recurrence = 'daily' | 'weekly';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Advance an ISO due date forward by recurrence steps until it is in the
 * future relative to `now` (defaults to Date.now()). Dates already in the
 * future are returned unchanged. Falls back to the original string if the
 * input isn't parseable.
 */
export function rollForward(dueAtIso: string, recurrence: Recurrence, now?: number): string {
  const step = recurrence === 'weekly' ? 7 * DAY_MS : DAY_MS;
  const t = new Date(dueAtIso).getTime();
  if (isNaN(t)) return dueAtIso;
  const ref = typeof now === 'number' ? now : Date.now();
  if (t > ref) return dueAtIso;
  const diff = ref - t;
  const steps = Math.floor(diff / step) + 1;
  return new Date(t + steps * step).toISOString();
}
