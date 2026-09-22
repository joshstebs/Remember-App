import { describe, expect, it } from 'vitest';
import { rollForward } from '../recurrence';

const DAY = 24 * 60 * 60 * 1000;
// Fixed reference "now" so tests don't depend on the wall clock.
const NOW = new Date('2026-09-21T12:00:00Z').getTime();

describe('rollForward', () => {
  it('leaves already-future dates unchanged (daily)', () => {
    const future = new Date(NOW + 2 * DAY).toISOString();
    expect(rollForward(future, 'daily', NOW)).toBe(future);
  });

  it('leaves already-future dates unchanged (weekly)', () => {
    const future = new Date(NOW + 9 * DAY).toISOString();
    expect(rollForward(future, 'weekly', NOW)).toBe(future);
  });

  it('advances a past daily due date to the next future occurrence', () => {
    const past = new Date(NOW - 3 * DAY).toISOString(); // 3 days ago
    const out = new Date(rollForward(past, 'daily', NOW)).getTime();
    expect(out).toBe(NOW - 3 * DAY + 4 * DAY); // tomorrow
    expect(out).toBeGreaterThan(NOW);
  });

  it('advances a past weekly due date to the next future occurrence', () => {
    const past = new Date(NOW - 10 * DAY).toISOString(); // 10 days ago
    const out = new Date(rollForward(past, 'weekly', NOW)).getTime();
    expect(out).toBe(NOW - 10 * DAY + 2 * 7 * DAY); // 4 days from now
    expect(out).toBeGreaterThan(NOW);
  });

  it('advances a just-passed due date by exactly one step', () => {
    const past = new Date(NOW - 60 * 1000).toISOString(); // 1 minute ago
    const out = new Date(rollForward(past, 'daily', NOW)).getTime();
    expect(out).toBeGreaterThan(NOW);
    expect(out - (NOW - 60 * 1000)).toBe(DAY);
  });

  it('keeps far-past dates landing just after now, not far in the future', () => {
    const past = new Date(NOW - 100 * DAY).toISOString();
    const out = new Date(rollForward(past, 'daily', NOW)).getTime();
    expect(out).toBeGreaterThan(NOW);
    expect(out - NOW).toBeLessThanOrEqual(DAY);
  });

  it('returns unparseable input unchanged', () => {
    expect(rollForward('not-a-date', 'daily', NOW)).toBe('not-a-date');
  });

  it('preserves the time-of-day when rolling forward', () => {
    const past = '2026-09-18T07:30:00.000Z';
    const out = new Date(rollForward(past, 'daily', NOW));
    expect(out.getUTCHours()).toBe(7);
    expect(out.getUTCMinutes()).toBe(30);
  });
});
