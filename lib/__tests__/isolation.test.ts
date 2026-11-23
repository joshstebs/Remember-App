import { beforeEach, describe, expect, it } from 'vitest';
import { GET as syncGet, PUT as syncPut } from '../../app/api/sync/route';
import { GET as devices } from '../../app/api/push/devices/route';
import { POST as subscribe } from '../../app/api/push/subscribe/route';
import { clearServerMemoryForTests } from '../kv';

const A = 'user-a-sync-id-0001';
const B = 'user-b-sync-id-0002';
const CREATED = '2026-10-12T12:00:00.000Z';

function reminder(id: string, title: string) {
  return { id, title, dueAt: null, done: false, createdAt: CREATED, updatedAt: CREATED };
}

describe('sync and push isolation', () => {
  beforeEach(() => {
    clearServerMemoryForTests();
  });

  it('does not return one sync dataset from another id', async () => {
    const upload = (id: string, title: string) =>
      syncPut(
        new Request('https://remember.example/api/sync', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id, reminders: [reminder(id, title)], goals: [], deleted: {}, deletedGoals: {} }),
        })
      );
    expect((await upload(A, 'Call A')).status).toBe(200);
    expect((await upload(B, 'Call B')).status).toBe(200);

    const fromHeader: any = await (await syncGet(new Request('https://remember.example/api/sync', { headers: { 'x-remember-sync-id': A } }))).json();
    const fromQuery: any = await (await syncGet(new Request(`https://remember.example/api/sync?id=${B}`))).json();
    expect(fromHeader.reminders.map((item: { title: string }) => item.title)).toEqual(['Call A']);
    expect(fromQuery.reminders.map((item: { title: string }) => item.title)).toEqual(['Call B']);
    expect(JSON.stringify(fromHeader)).not.toContain('Call B');
  });

  it('does not list another user push subscription or its keys', async () => {
    const res = await subscribe(
      new Request('https://remember.example/api/push/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          syncId: A,
          deviceId: 'phone-a-0001',
          subscription: { endpoint: 'https://push.example/user-a-endpoint', keys: { p256dh: 'public-key', auth: 'push-secret-a' } },
        }),
      })
    );
    expect(res.status).toBe(200);

    const own = await devices(new Request('https://remember.example/api/push/devices', { headers: { 'x-remember-sync-id': A } }));
    const other = await devices(new Request(`https://remember.example/api/push/devices?syncId=${B}`));
    const ownBody: any = await own.json();
    const otherBody: any = await other.json();
    expect(ownBody.devices).toEqual([{ deviceId: 'phone-a-0001', endpointTail: 'endpoint' }]);
    expect(otherBody.devices).toEqual([]);
    expect(JSON.stringify(ownBody)).not.toContain('push-secret-a');
    expect(JSON.stringify(ownBody)).not.toContain('https://push.example/user-a-endpoint');
  });
});
