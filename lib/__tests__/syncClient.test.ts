import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enableSync, pushSync, pullSync } from '../sync';
import { addReminder, loadReminders } from '../store';

describe('sync client', () => {
  beforeEach(() => {
    const local = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => local.set(key, value),
    });
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    enableSync('first');
  });

  it('ignores a pull response after switching sync IDs', async () => {
    let finish!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal('fetch', fetchMock);
    const pending = pullSync();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toBe('/api/sync');
    expect(url).not.toContain('id=');
    expect(init.headers['X-Remember-Sync-Id']).toBe('first');
    enableSync('second');
    finish(Response.json({ reminders: [{ id: 'remote', title: 'Old account' }], goals: [] }));
    expect(await pending).toBe(false);
    expect(loadReminders()).toEqual([]);
  });

  it('keeps offline edits and uploads them after reconnect', async () => {
    addReminder({ title: 'Offline task' });
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('offline');
    }));
    expect(await pushSync()).toBe(false);
    expect(await pullSync()).toBe(false);
    expect(loadReminders().map((reminder) => reminder.title)).toEqual(['Offline task']);

    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return Response.json({ ok: true });
      return new Response(JSON.stringify({ error: 'Not found.' }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    expect(await pushSync()).toBe(true);
    expect(await pullSync()).toBe(true);
    expect(loadReminders().map((reminder) => reminder.title)).toEqual(['Offline task']);
    const uploaded = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(uploaded.reminders.map((reminder: { title: string }) => reminder.title)).toEqual(['Offline task']);
  });

  it('serializes uploads and reads the latest local state for the next upload', async () => {
    let finish!: (response: Response) => void;
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const first = pushSync();
    await Promise.resolve();
    addReminder({ title: 'New edit' });
    const second = pushSync();
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    finish(Response.json({ ok: true }));
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).reminders[0].title).toBe('New edit');
  });
});
