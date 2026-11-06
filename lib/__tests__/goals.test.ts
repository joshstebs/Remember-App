import { afterEach, describe, expect, it, vi } from 'vitest';
import { addGoal, loadGoals, nextCheckinFrom, updateGoal } from '../goals';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-09-26T12:00:00Z');

describe('nextCheckinFrom', () => {
  it('advances 7 days for weekly', () => {
    const out = nextCheckinFrom(NOW, 'weekly').getTime();
    expect(out).toBe(NOW.getTime() + 7 * DAY);
  });

  it('advances 14 days for biweekly', () => {
    const out = nextCheckinFrom(NOW, 'biweekly').getTime();
    expect(out).toBe(NOW.getTime() + 14 * DAY);
  });

  it('advances one calendar month for monthly', () => {
    const out = nextCheckinFrom(NOW, 'monthly');
    expect(out.getUTCFullYear()).toBe(2026);
    expect(out.getUTCMonth()).toBe(9); // October (0-indexed)
    expect(out.getUTCDate()).toBe(26);
    expect(out.getTime()).toBeGreaterThan(NOW.getTime());
  });

  it('clamps monthly check-ins to the last day of a short month', () => {
    const jan31 = new Date('2026-01-31T12:00:00Z');
    const out = nextCheckinFrom(jan31, 'monthly');
    expect(out.getTime()).toBeGreaterThan(jan31.getTime());
    expect(out.toISOString()).toBe('2026-02-28T12:00:00.000Z');
    expect(nextCheckinFrom(new Date('2028-01-31T12:00:00Z'), 'monthly').toISOString()).toBe('2028-02-29T12:00:00.000Z');
  });

  it('always lands in the future', () => {
    for (const c of ['weekly', 'biweekly', 'monthly'] as const) {
      expect(nextCheckinFrom(new Date(), c).getTime()).toBeGreaterThan(Date.now());
    }
  });
});

describe('goal cadence changes', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('reschedules a changed cadence but preserves the date for unrelated edits', () => {
    const local = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => local.set(key, value),
    });
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-31T12:00:00Z'));
    const goal = addGoal({ title: 'Learn', cadence: 'weekly' });
    updateGoal(goal.id, { title: 'Learn more', cadence: 'weekly' });
    expect(loadGoals()[0].nextCheckinAt).toBe('2026-02-07T12:00:00.000Z');
    updateGoal(goal.id, { cadence: 'monthly' });
    expect(loadGoals()[0].nextCheckinAt).toBe('2026-02-28T12:00:00.000Z');
  });
});

