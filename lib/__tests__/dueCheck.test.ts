import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkDueLocal } from '../dueCheck';
import { loadReminders, saveReminders, updateReminder } from '../store';
import { loadGoals, saveGoals } from '../goals';

const NOW = '2026-10-13T12:00:00.000Z';
const DUE = '2026-10-12T12:00:00.000Z';
const send = vi.fn();

describe('foreground due reminders', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    const local = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => local.get(key) ?? null, setItem: (key: string, value: string) => local.set(key, value) });
    vi.stubGlobal('window', { Notification: {}, dispatchEvent: vi.fn() });
    vi.stubGlobal('Notification', { permission: 'granted' });
    vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve({ showNotification: send }) } });
    send.mockReset().mockResolvedValue(undefined);
    saveReminders([{ id: 'r', title: 'Call', dueAt: DUE, done: false, createdAt: DUE, updatedAt: DUE }]);
    saveGoals([{ id: 'g', title: 'Learn', cadence: 'weekly', nextCheckinAt: DUE, checkins: [], archived: false, createdAt: DUE, updatedAt: DUE }]);
  });

  it('does not consume due reminders or goal check-ins without notification permission', async () => {
    vi.stubGlobal('Notification', { permission: 'denied' });
    await checkDueLocal();
    expect(loadReminders()[0].notified).toBeUndefined();
    expect(loadGoals()[0].nextCheckinAt).toBe(DUE);
    expect(send).not.toHaveBeenCalled();
  });

  it('retains failed recurring notifications for retry', async () => {
    saveReminders([{ ...loadReminders()[0], recurrence: 'daily' }]);
    send.mockRejectedValue(new Error('notification unavailable'));
    await checkDueLocal();
    expect(loadReminders()[0].dueAt).toBe(DUE);
    expect(loadGoals()[0].nextCheckinAt).toBe(DUE);
    send.mockResolvedValue(undefined);
    await checkDueLocal();
    expect(loadReminders()[0].dueAt).toBe('2026-10-14T12:00:00.000Z');
  });

  it('marks successful one-time alerts only once and ignores malformed due dates', async () => {
    saveGoals([]);
    saveReminders([...loadReminders(), { ...loadReminders()[0], id: 'invalid', dueAt: 'not-a-date' }]);
    await checkDueLocal();
    await checkDueLocal();
    expect(send).toHaveBeenCalledOnce();
    expect(loadReminders()[0].notified).toBe(true);
    expect(loadReminders()[1].notified).toBeUndefined();
  });

  it('alerts again after a notified reminder is rescheduled', async () => {
    saveGoals([]);
    await checkDueLocal();
    updateReminder('r', { dueAt: '2026-10-13T13:00:00.000Z' });
    expect(loadReminders()[0].notified).toBe(false);
    vi.setSystemTime(new Date('2026-10-13T13:00:00.000Z'));
    await checkDueLocal();
    expect(send).toHaveBeenCalledTimes(2);
    expect(loadReminders()[0].updatedAt).toBe('2026-10-13T13:00:00.000Z');
  });

  it('coalesces overlapping checks into one delivery', async () => {
    saveGoals([]);
    let finish!: () => void;
    send.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    const first = checkDueLocal();
    const second = checkDueLocal();
    expect(first).toBe(second);
    await Promise.resolve();
    finish();
    await Promise.all([first, second]);
    expect(send).toHaveBeenCalledOnce();
  });
});
