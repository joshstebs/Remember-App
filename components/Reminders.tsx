'use client';

import { useEffect, useState } from 'react';
import {
  Reminder,
  loadReminders,
  addReminder,
  toggleReminder,
  deleteReminder,
  updateReminder,
} from '@/lib/store';
import { googleCalendarUrl, downloadIcs } from '@/lib/calendar';
import {
  getSyncId,
  enableSync,
  disableSync,
  pushSync,
  pullSync,
  recordDeletion,
  undoReminderDelete,
} from '@/lib/sync';
import {
  partitionReminders,
  recurrenceLabel,
  snoozeDueAt,
  toDatetimeLocalValue,
  type ReminderListFilter,
} from '@/lib/reminderView';
import { consumeStorageWriteError } from '@/lib/storageWrite';

function fmtDue(iso: string | null): string {
  if (!iso) return 'No date';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'No date';
  const now = new Date();
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (sameDay(d, now)) return `Today ${time}`;
  if (sameDay(d, tomorrow)) return `Tomorrow ${time}`;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ` ${time}`;
}

const FILTERS: { id: ReminderListFilter; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'repeating', label: 'Repeating' },
  { id: 'done', label: 'Done' },
];

type Draft = { title: string; due: string; notes: string; recurrence: '' | 'daily' | 'weekly' };

export default function Reminders() {
  const [items, setItems] = useState<Reminder[]>([]);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [notifState, setNotifState] = useState<string>('unknown');
  const [syncId, setSyncId] = useState<string | null>(null);
  const [linkInput, setLinkInput] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');
  const [storageError, setStorageError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ReminderListFilter>('open');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({ title: '', due: '', notes: '', recurrence: '' });
  const [undo, setUndo] = useState<{ reminder: Reminder } | null>(null);
  const [ready, setReady] = useState(false);

  const refresh = () => {
    setItems(loadReminders());
    if (consumeStorageWriteError()) {
      setStorageError("Couldn't save on this device. Free some space and try again.");
    }
  };

  useEffect(() => {
    refresh();
    setSyncId(getSyncId());
    setReady(true);
    if ('Notification' in window) setNotifState(Notification.permission);
    const h = () => refresh();
    window.addEventListener('reminders-changed', h);
    return () => window.removeEventListener('reminders-changed', h);
  }, []);

  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), 8000);
    return () => window.clearTimeout(t);
  }, [undo]);

  function add() {
    const t = title.trim();
    if (!t) return;
    addReminder({ title: t, dueAt: due ? new Date(due).toISOString() : null });
    setTitle('');
    setDue('');
    void pushSync();
  }

  function toggle(id: string) {
    toggleReminder(id);
    void pushSync();
  }

  function remove(r: Reminder) {
    deleteReminder(r.id);
    recordDeletion(r.id);
    setUndo({ reminder: r });
    if (editing === r.id) setEditing(null);
    void pushSync();
  }

  function undoDelete() {
    if (!undo) return;
    undoReminderDelete(undo.reminder);
    setUndo(null);
    void pushSync();
  }

  function startEdit(r: Reminder) {
    setEditing(r.id);
    setDraft({
      title: r.title,
      due: toDatetimeLocalValue(r.dueAt),
      notes: r.notes || '',
      recurrence: r.recurrence || '',
    });
  }

  function saveEdit(id: string) {
    const next = draft.title.trim();
    if (!next) return;
    updateReminder(id, {
      title: next,
      dueAt: draft.due ? new Date(draft.due).toISOString() : null,
      notes: draft.notes.trim(),
      recurrence: draft.recurrence || null,
    });
    setEditing(null);
    void pushSync();
  }

  function snooze(id: string, preset: 'hour' | 'tomorrow') {
    updateReminder(id, { dueAt: snoozeDueAt(preset) });
    void pushSync();
  }

  async function enableNotifs() {
    try {
      if ('Notification' in window) {
        const p = await Notification.requestPermission();
        setNotifState(p);
      }
    } catch {
      /* noop */
    }
  }

  async function doEnableSync() {
    setSyncBusy(true);
    setSyncMsg('Turning sync on…');
    const id = enableSync();
    const ok = await pushSync();
    setSyncId(id);
    setSyncMsg(ok ? 'Sync is on. Copy the ID onto your other devices.' : 'Sync ID saved here, but the server was unreachable.');
    setSyncBusy(false);
  }

  async function doLink() {
    const id = linkInput.trim();
    if (!id) return;
    setSyncBusy(true);
    setSyncMsg('Linking…');
    enableSync(id);
    const ok = (await pullSync()) && (await pushSync());
    setSyncId(getSyncId());
    refresh();
    setLinkInput('');
    setSyncMsg(ok ? 'Linked. Reminders from your other device are merged in.' : 'The ID is saved, but the server was unreachable.');
    setSyncBusy(false);
  }

  async function doSyncNow() {
    setSyncBusy(true);
    setSyncMsg('Syncing…');
    const ok = (await pushSync()) && (await pullSync());
    refresh();
    setSyncMsg(ok ? 'Synced.' : 'Server unreachable. Your latest edits are still on this device.');
    setSyncBusy(false);
  }

  function doDisableSync() {
    disableSync();
    setSyncId(null);
    setSyncMsg('Sync is off on this device. Nothing was deleted.');
  }

  const now = new Date();
  const { open, done } = partitionReminders(items, { query, filter, now });
  const nothingHere = items.length === 0;
  const noMatches = !nothingHere && open.length === 0 && done.length === 0;

  function renderCard(r: Reminder, isDone: boolean) {
    const isOverdue = !isDone && !!r.dueAt && new Date(r.dueAt) < now;
    const repeat = recurrenceLabel(r.recurrence);
    return (
      <li key={r.id} className={`rem-card ${isOverdue ? 'overdue' : ''} ${isDone ? 'done' : ''}`}>
        <button
          type="button"
          className="rem-check"
          onClick={() => toggle(r.id)}
          aria-label={isDone ? `Reopen "${r.title}"` : `Mark "${r.title}" done`}
        >
          {isDone ? '●' : '○'}
        </button>
        <div className="rem-body">
          {editing === r.id ? (
            <div className="edit-grid">
              <input
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                aria-label="Reminder title"
              />
              <input
                type="datetime-local"
                value={draft.due}
                onChange={(e) => setDraft({ ...draft, due: e.target.value })}
                aria-label="Due date and time"
              />
              <input
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                placeholder="Notes"
                aria-label="Notes"
              />
              <select
                value={draft.recurrence}
                onChange={(e) => setDraft({ ...draft, recurrence: e.target.value as Draft['recurrence'] })}
                aria-label="Repeat"
              >
                <option value="">Does not repeat</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </select>
              <div className="rem-actions">
                <button type="button" className="add-btn" onClick={() => saveEdit(r.id)} disabled={!draft.title.trim()}>
                  Save
                </button>
                <button type="button" className="cal-btn" onClick={() => setEditing(null)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="rem-title">{r.title}</div>
              <div className="rem-due">
                {isOverdue ? 'Overdue · ' : ''}
                {fmtDue(r.dueAt)}
                {repeat ? ` · ${repeat}` : ''}
              </div>
              {r.notes && <div className="rem-notes">{r.notes}</div>}
              {!isDone && (
                <div className="rem-actions">
                  <button type="button" className="cal-btn" onClick={() => snooze(r.id, 'hour')}>
                    Snooze 1 hour
                  </button>
                  <button type="button" className="cal-btn" onClick={() => snooze(r.id, 'tomorrow')}>
                    Tomorrow 8am
                  </button>
                  <button type="button" className="cal-btn" onClick={() => startEdit(r)}>
                    Edit
                  </button>
                </div>
              )}
              {!isDone && (
                <div className="rem-cal">
                  <a href={googleCalendarUrl(r)} target="_blank" rel="noreferrer" className="cal-btn">
                    Google Calendar
                  </a>
                  <button type="button" className="cal-btn" onClick={() => downloadIcs(r)}>
                    Download .ics
                  </button>
                </div>
              )}
              {isDone && (
                <div className="rem-actions">
                  <button type="button" className="cal-btn" onClick={() => startEdit(r)}>
                    Edit
                  </button>
                </div>
              )}
            </>
          )}
        </div>
        <button type="button" className="rem-del" onClick={() => remove(r)} aria-label={`Delete "${r.title}"`}>
          ✕
        </button>
      </li>
    );
  }

  return (
    <div className="reminders">
      <div className="rem-add">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add();
          }}
          placeholder="New reminder…"
          aria-label="Reminder title"
          autoComplete="off"
        />
        <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date and time" />
        <button type="button" className="add-btn" onClick={add} disabled={!title.trim()}>
          Add
        </button>
      </div>

      <label className="search-field">
        <span className="sr-only">Search reminders</span>
        <input
          className="search-input"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search reminders"
          aria-label="Search reminders"
        />
      </label>
      <div className="filters" role="toolbar" aria-label="Filter reminders">
        {FILTERS.map((f) => (
          <button
            type="button"
            key={f.id}
            className="filter-chip"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {storageError && (
        <div className="notice" role="alert">
          <strong>Save failed.</strong>
          <p>{storageError}</p>
          <button type="button" className="text-btn" onClick={() => setStorageError('')}>
            Dismiss
          </button>
        </div>
      )}

      {notifState === 'default' && (
        <button type="button" className="text-btn notif-enable" onClick={enableNotifs}>
          Enable due-reminder notifications
        </button>
      )}
      {notifState === 'denied' && (
        <p className="sync-msg">Notifications are blocked in the browser settings for this site.</p>
      )}

      <div className="sync-bar" aria-busy={syncBusy}>
        {!syncId ? (
          <>
            <button type="button" className="text-btn" onClick={doEnableSync} disabled={syncBusy}>
              Enable cross-device sync
            </button>
            <div className="sync-link">
              <input
                value={linkInput}
                onChange={(e) => setLinkInput(e.target.value)}
                placeholder="Paste sync ID"
                aria-label="Sync ID from another device"
                autoComplete="off"
              />
              <button type="button" className="text-btn" onClick={doLink} disabled={syncBusy || !linkInput.trim()}>
                Link
              </button>
            </div>
          </>
        ) : (
          <>
            <span className="sync-on">Sync on</span>
            <code className="sync-id" title="Share this ID with your other devices">
              {syncId.slice(0, 8)}…
            </code>
            <button
              type="button"
              className="text-btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(syncId);
                  setSyncMsg('Sync ID copied. Paste it on your other device.');
                } catch {
                  setSyncMsg('Clipboard blocked. The sync ID is in the field below.');
                  setLinkInput(syncId);
                }
              }}
            >
              Copy ID
            </button>
            <button type="button" className="text-btn" onClick={doSyncNow} disabled={syncBusy}>
              Sync now
            </button>
            <button type="button" className="text-btn danger" onClick={doDisableSync}>
              Turn off
            </button>
          </>
        )}
      </div>
      {syncMsg && (
        <div className="sync-msg" role="status">
          {syncMsg}
        </div>
      )}
      {undo && (
        <div className="undo" role="status">
          <span>Deleted “{undo.reminder.title}”.</span>
          <button type="button" className="text-btn" onClick={undoDelete}>
            Undo
          </button>
        </div>
      )}

      {!ready && (
        <div className="rem-empty" role="status">
          <h2>Loading reminders…</h2>
        </div>
      )}
      {ready && nothingHere && (
        <div className="rem-empty">
          <h2>No reminders yet</h2>
          <p>Add one above, or ask in the chat — try “remind me to call Mom tomorrow at 6pm”.</p>
        </div>
      )}
      {ready && noMatches && (
        <div className="rem-empty">
          <h2>Nothing matches</h2>
          <p>Try a different word, or switch the filter.</p>
        </div>
      )}

      {open.length > 0 && <ul className="rem-list">{open.map((r) => renderCard(r, false))}</ul>}

      {done.length > 0 && (
        <>
          <h3 className="section-label">Done</h3>
          <ul className="rem-list">{done.map((r) => renderCard(r, true))}</ul>
        </>
      )}
    </div>
  );
}
