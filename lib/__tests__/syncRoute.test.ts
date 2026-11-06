import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncRecord } from '../kv';

const state = vi.hoisted(() => ({ records: new Map<string, unknown>() }));
vi.mock('../kv', () => ({
  sGet: async (key: string) => structuredClone(state.records.get(key) ?? null),
  sSet: async (key: string, value: unknown) => { state.records.set(key, structuredClone(value)); },
  sUpdate: async (key: string, update: (value: any) => any) => {
    const value = update(structuredClone(state.records.get(key) ?? null));
    if (value === null) state.records.delete(key);
    else if (value !== undefined) state.records.set(key, structuredClone(value));
  },
  sDel: async (key: string) => { state.records.delete(key); },
  syncKey: (id: string) => `remember:sync:${id}`,
  isStorageNotConfigured: () => false,
  storageMissingResponse: vi.fn(),
}));
import { PUT } from '../../app/api/sync/route';

const key = 'remember:sync:fixture';
const CREATED = '2026-10-12T12:00:00.000Z';
const DELETED = new Date('2026-10-13T12:00:00.000Z').getTime();
const reminder = { id: 'r', title: 'Call', dueAt: null, done: false, createdAt: CREATED, updatedAt: CREATED };
const goal = { id: 'g', title: 'Learn', cadence: 'weekly' as const, nextCheckinAt: CREATED, checkins: [], archived: false, createdAt: CREATED, updatedAt: CREATED };

async function upload(body: object) {
  return PUT(new Request('https://remember.example/api/sync', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'fixture', reminders: [], ...body }) }));
}

describe('sync deletions', () => {
  beforeEach(() => {
    state.records.clear();
    state.records.set(key, { reminders: [reminder], goals: [goal], deleted: {}, deletedGoals: {}, updatedAt: 0, subscriptions: [{ deviceId: 'phone' }] });
  });

  it('removes stored items when the deleting client only sends tombstones', async () => {
    expect((await upload({ deleted: { r: DELETED }, deletedGoals: { g: DELETED }, goals: [] })).status).toBe(200);
    expect(state.records.get(key)).toMatchObject({ reminders: [], goals: [], subscriptions: [{ deviceId: 'phone' }] });
    await upload({ reminders: [reminder], goals: [goal] });
    expect(state.records.get(key)).toMatchObject({ reminders: [], goals: [] });
  });

  it('preserves goals for older reminder-only clients and newer edits beat old tombstones', async () => {
    await upload({ deleted: { r: DELETED }, reminders: [{ ...reminder, updatedAt: '2026-10-14T12:00:00.000Z' }] });
    const stored = state.records.get(key) as SyncRecord;
    expect(stored.reminders).toHaveLength(1);
    expect(stored.goals).toEqual([goal]);
  });

  it('does not let a deleted stale upload erase a newer stored edit', async () => {
    const newer = '2026-10-14T12:00:00.000Z';
    await upload({ reminders: [{ ...reminder, updatedAt: newer }], goals: [{ ...goal, updatedAt: newer }] });
    await upload({ reminders: [reminder], goals: [goal], deleted: { r: DELETED }, deletedGoals: { g: DELETED } });
    const stored = state.records.get(key) as SyncRecord;
    expect(stored.reminders[0].updatedAt).toBe(newer);
    expect(stored.goals[0].updatedAt).toBe(newer);
  });
});

