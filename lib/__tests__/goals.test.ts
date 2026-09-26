import { describe, expect, it } from 'vitest';
import { nextCheckinFrom } from '../goals';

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

  it('monthly handles month-end rollover without crashing', () => {
    const jan31 = new Date('2026-01-31T12:00:00Z');
    const out = nextCheckinFrom(jan31, 'monthly');
    expect(out.getTime()).toBeGreaterThan(jan31.getTime());
    expect(out.getUTCMonth()).toBeLessThanOrEqual(2); // Feb or Mar after rollover
  });

  it('always lands in the future', () => {
    for (const c of ['weekly', 'biweekly', 'monthly'] as const) {
      expect(nextCheckinFrom(new Date(), c).getTime()).toBeGreaterThan(Date.now());
    }
  });
});
