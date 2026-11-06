import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncRecord } from '../kv';

const state = vi.hoisted(() => ({ records: new Map<string, unknown>(), send: vi.fn(), lease: null as string | null }));
vi.mock('../kv', () => ({
  sGet: async (key: string) => structuredClone(state.records.get(key) ?? null),
  sSet: async (key: string, value: unknown) => { state.records.set(key, structuredClone(value)); },
  sUpdate: async (key: string, update: (value: any) => any) => {
    const value = update(structuredClone(state.records.get(key) ?? null));
    if (value === null) state.records.delete(key);
    else if (value !== undefined) state.records.set(key, structuredClone(value));
  },
  sAcquireLease: async (_key: string, token: string) => {
    if (state.lease) return false;
    state.lease = token;
    return true;
  },
  sReleaseLease: async (_key: string, token: string) => { if (state.lease === token) state.lease = null; },
  sKeys: async (pattern: string) => [...state.records.keys()].filter(key => key.startsWith(pattern.slice(0, -1))),
  notifiedKey: (id: string) => `remember:notified:${id}`,
  isStorageNotConfigured: () => false,
  storageMissingResponse: vi.fn(),
}));
vi.mock('../webpush', () => ({ getWebPush: () => ({ sendNotification: state.send }) }));
import { GET } from '../../app/api/push/check-due/route';

const NOW = '2026-10-13T12:00:00.000Z';
const DUE = '2026-10-12T12:00:00.000Z';
const key = 'remember:sync:fixture';

function dataset(): SyncRecord {
  return {
    reminders: [], deleted: {}, goals: [], deletedGoals: {}, updatedAt: 0,
    subscriptions: [{ deviceId: 'phone', subscription: { endpoint: 'https://push.example/device', keys: { auth: 'fixture', p256dh: 'fixture' } } }],
  };
}

function goal(): SyncRecord['goals'][number] {
  return { id: 'goal', title: 'Learn French', cadence: 'weekly', nextCheckinAt: DUE, checkins: [], archived: false, createdAt: DUE, updatedAt: DUE };
}

function reminder(): SyncRecord['reminders'][number] {
  return { id: 'reminder', title: 'Practice', dueAt: DUE, recurrence: 'daily', done: false, createdAt: DUE, updatedAt: DUE };
}

async function scan() {
  return (await GET(new Request('https://remember.example/api/push/check-due', { headers: { authorization: 'Bearer fixture-secret' } }))).json();
}

describe('due push scan', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    vi.stubEnv('CRON_SECRET', 'fixture-secret');
    state.records.clear();
    state.lease = null;
    state.send.mockReset().mockResolvedValue(undefined);
  });

  it('sends goal check-ins when there are no due reminders', async () => {
    state.records.set(key, { ...dataset(), goals: [goal()] });
    expect(await scan()).toMatchObject({ notified: 0, goalCheckins: 1 });
    expect(state.send).toHaveBeenCalledOnce();
    expect((state.records.get(key) as SyncRecord).goals[0].nextCheckinAt).toBe('2026-10-20T12:00:00.000Z');
    expect(await scan()).toMatchObject({ goalCheckins: 0 });
    expect(state.send).toHaveBeenCalledOnce();
  });

  it('persists recurring reminder advances without a goal in the dataset', async () => {
    state.records.set(key, { ...dataset(), reminders: [reminder()] });
    expect(await scan()).toMatchObject({ notified: 1 });
    expect((state.records.get(key) as SyncRecord).reminders[0].dueAt).toBe('2026-10-14T12:00:00.000Z');
    expect(await scan()).toMatchObject({ notified: 0 });
    expect(state.send).toHaveBeenCalledOnce();
  });

  it('retries failed reminders and goal check-ins without advancing either', async () => {
    state.records.set(key, { ...dataset(), reminders: [reminder()], goals: [goal()] });
    state.send.mockRejectedValue({ statusCode: 503 });
    expect(await scan()).toMatchObject({ notified: 0, goalCheckins: 0 });
    const stored = state.records.get(key) as SyncRecord;
    expect(stored.reminders[0].dueAt).toBe(DUE);
    expect(stored.goals[0].nextCheckinAt).toBe(DUE);
    expect(state.send).toHaveBeenCalledTimes(2);
  });

  it('still attempts a goal check-in after its reminder notification failed', async () => {
    state.records.set(key, { ...dataset(), reminders: [reminder()], goals: [goal()] });
    state.send.mockRejectedValueOnce({ statusCode: 503 });
    expect(await scan()).toMatchObject({ notified: 0, goalCheckins: 1 });
  });

  it('preserves edits, deletions, and new subscriptions made during a push', async () => {
    state.records.set(key, { ...dataset(), reminders: [reminder()], goals: [goal()] });
    state.send.mockImplementationOnce(async () => {
      const current = structuredClone(state.records.get(key) as SyncRecord);
      current.reminders[0].title = 'Edited during delivery';
      current.reminders[0].updatedAt = '2026-10-13T12:00:01.000Z';
      current.goals = [];
      current.subscriptions.push({ deviceId: 'tablet', subscription: { endpoint: 'https://push.example/tablet', keys: { auth: 'a', p256dh: 'p' } } });
      state.records.set(key, current);
    });
    await scan();
    const stored = state.records.get(key) as SyncRecord;
    expect(stored.reminders[0].title).toBe('Edited during delivery');
    expect(stored.reminders[0].dueAt).toBe(DUE);
    expect(stored.goals).toEqual([]);
    expect(stored.subscriptions.map((s) => s.deviceId)).toEqual(['phone', 'tablet']);
  });

  it('does not send duplicate notifications from overlapping scans', async () => {
    state.records.set(key, { ...dataset(), reminders: [reminder()] });
    let finish!: () => void;
    let started!: () => void;
    const sending = new Promise<void>((resolve) => { started = resolve; });
    state.send.mockImplementationOnce(() => { started(); return new Promise<void>((resolve) => { finish = resolve; }); });
    const first = scan();
    await sending;
    expect(await scan()).toMatchObject({ ok: true, skipped: 'already-running' });
    expect(state.send).toHaveBeenCalledOnce();
    finish();
    expect(await first).toMatchObject({ notified: 1 });
    expect(state.lease).toBeNull();
  });

  it('honours foreground delivery but alerts again for a rescheduled occurrence', async () => {
    const r = { ...reminder(), recurrence: null, notified: true };
    state.records.set(key, { ...dataset(), reminders: [r] });
    expect(await scan()).toMatchObject({ notified: 0 });
    state.records.set(key, { ...dataset(), reminders: [{ ...r, notified: false }] });
    // Old server versions tracked IDs, which must not suppress a reschedule.
    state.records.set('remember:notified:fixture', [r.id]);
    expect(await scan()).toMatchObject({ notified: 1 });
    expect((state.records.get(key) as SyncRecord).reminders[0].notified).toBe(true);
    expect(await scan()).toMatchObject({ notified: 0 });
  });
});

