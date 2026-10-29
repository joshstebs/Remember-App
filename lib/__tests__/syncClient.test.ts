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
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    const pending = pullSync();
    enableSync('second');
    finish(Response.json({ reminders: [{ id: 'remote', title: 'Old account' }], goals: [] }));
    expect(await pending).toBe(false);
    expect(loadReminders()).toEqual([]);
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
