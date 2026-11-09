import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addReminder, completeReminder, loadReminders, saveReminders, toggleReminder } from '../store';
import { executeTool } from '../tools';
import { deleteReminder } from '../store';
import { enableSync, recordDeletion, undoReminderDelete, pushSync } from '../sync';
import { addGoal, loadGoals } from '../goals';
import { partitionReminders, snoozeDueAt, toDatetimeLocalValue } from '../reminderView';
import { formatGoalDate } from '../goalView';
import { consumeStorageWriteError } from '../storageWrite';
import { buildIcs } from '../calendar';
import { claimVoiceSession } from '../voice';

describe('reminder workflow repairs', () => {
  beforeEach(() => {
    const local = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => local.set(key, value),
    });
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    vi.useRealTimers();
  });

  it('does not reopen a reminder when complete is called twice', () => {
    const created = addReminder({ title: 'Call Mom' });
    executeTool('complete_reminder', { id: created.id });
    executeTool('complete_reminder', { id: created.id });
    expect(loadReminders()[0].done).toBe(true);
    toggleReminder(created.id);
    expect(loadReminders()[0].done).toBe(false);
    completeReminder(created.id);
    expect(loadReminders()[0].done).toBe(true);
  });

  it('can delete a finished reminder by title', () => {
    const created = addReminder({ title: 'File the form' });
    executeTool('complete_reminder', { id: created.id });
    const result = executeTool('delete_reminder', { title: 'file the form' });
    expect(result.ok).toBe(true);
    expect(loadReminders()).toHaveLength(0);
  });

  it('ignores a second identical add inside the double-tap window', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-09T15:00:00Z'));
    const first = addReminder({ title: 'Take out the trash', dueAt: '2026-11-10T12:00:00.000Z' });
    const second = addReminder({ title: 'Take out the trash', dueAt: '2026-11-10T12:00:00.000Z' });
    expect(second.id).toBe(first.id);
    expect(loadReminders()).toHaveLength(1);
    vi.setSystemTime(new Date('2026-11-09T15:00:02Z'));
    const third = addReminder({ title: 'Take out the trash', dueAt: '2026-11-10T12:00:00.000Z' });
    expect(third.id).not.toBe(first.id);
  });

  it('ignores a second identical goal inside the double-tap window', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-09T15:00:00Z'));
    const first = addGoal({ title: 'Pay down the line of credit', cadence: 'weekly' });
    const second = addGoal({ title: 'Pay down the line of credit', cadence: 'weekly' });
    expect(second.id).toBe(first.id);
    expect(loadGoals()).toHaveLength(1);
  });

  it('undo restores a deleted reminder and drops the local tombstone', async () => {
    const created = addReminder({ title: 'Call Mom' });
    deleteReminder(created.id);
    recordDeletion(created.id);
    const fetchMock = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    enableSync('device-a');
    undoReminderDelete(created);
    expect(loadReminders().map((r) => r.title)).toEqual(['Call Mom']);
    expect(await pushSync()).toBe(true);
    const init = (fetchMock.mock.calls as unknown as [unknown, { body?: string }][])[0][1];
    const body = JSON.parse(String(init?.body));
    expect(body.reminders).toHaveLength(1);
    expect(body.deleted['Call Mom'] || body.deleted[created.id]).toBeUndefined();
  });

  it('reports a failed local write instead of pretending it saved', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => '[]',
      setItem: () => {
        throw new Error('quota');
      },
    });
    addReminder({ title: 'Will not fit' });
    expect(consumeStorageWriteError()).toBe(true);
  });

  it('keeps a corrupt stored row from crashing the list', () => {
    saveReminders([]);
    localStorage.setItem(
      'remember.reminders.v1',
      JSON.stringify([null, { id: 'ok', title: { bad: true }, createdAt: '2026-11-01T00:00:00.000Z' }])
    );
    const items = loadReminders();
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('Untitled');
  });

  it('filters, snoozes, and formats editor dates', () => {
    const now = new Date(2026, 10, 9, 15, 0, 0);
    const items = [
      { id: '1', title: 'Call Mom', notes: 'dentist', dueAt: '2026-11-08T12:00:00.000Z', done: false, createdAt: '', updatedAt: '' },
      { id: '2', title: 'Stretch', dueAt: '2026-11-12T12:00:00.000Z', done: false, createdAt: '', updatedAt: '', recurrence: 'daily' as const },
      { id: '3', title: 'Old task', dueAt: null, done: true, createdAt: '', updatedAt: '' },
    ];
    expect(partitionReminders(items, { filter: 'overdue', now }).open.map((r) => r.id)).toEqual(['1']);
    expect(partitionReminders(items, { filter: 'open', query: 'dentist', now }).open.map((r) => r.id)).toEqual(['1']);
    expect(partitionReminders(items, { filter: 'repeating', now }).open.map((r) => r.id)).toEqual(['2']);
    expect(partitionReminders(items, { filter: 'done', query: 'old', now }).done.map((r) => r.id)).toEqual(['3']);
    const hour = new Date(snoozeDueAt('hour', now));
    expect(hour.getTime() - now.getTime()).toBe(60 * 60 * 1000);
    const tomorrow = new Date(snoozeDueAt('tomorrow', now));
    expect(tomorrow.getDate()).toBe(10);
    expect(tomorrow.getHours()).toBe(8);
    const local = toDatetimeLocalValue(now.toISOString());
    expect(local.startsWith('2026-11-09T')).toBe(true);
  });

  it('labels a goal date by calendar day across midnight', () => {
    const now = new Date(2026, 10, 9, 23, 30);
    const tomorrow = new Date(2026, 10, 10, 0, 20);
    expect(formatGoalDate(tomorrow.toISOString(), now)).toBe('Tomorrow');
    expect(formatGoalDate(now.toISOString(), now)).toBe('Today');
  });

  it('escapes calendar text so a title cannot add extra events', () => {
    const ics = buildIcs({ id: 'abc\nBEGIN:VEVENT', title: 'Call\nMom; today', dueAt: null }, new Date('2026-11-09T12:00:00Z'));
    expect(ics).not.toContain('BEGIN:VEVENT\nBEGIN:VEVENT');
    expect(ics).toContain('SUMMARY:Call\\nMom\\; today');
    expect(ics.split('BEGIN:VEVENT')).toHaveLength(2);
  });

  it('ignores a second voice start while a session is already claimed', () => {
    const flag = { current: false };
    expect(claimVoiceSession(flag)).toBe(true);
    expect(claimVoiceSession(flag)).toBe(false);
  });
});
