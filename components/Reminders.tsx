'use client';

import { useEffect, useState } from 'react';
import { Reminder, loadReminders, addReminder, toggleReminder, deleteReminder } from '@/lib/store';
import { googleCalendarUrl, downloadIcs } from '@/lib/calendar';
import { getSyncId, enableSync, disableSync, pushSync, pullSync, recordDeletion } from '@/lib/sync';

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

export default function Reminders() {
  const [items, setItems] = useState<Reminder[]>([]);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [notifState, setNotifState] = useState<string>('unknown');
  const [syncId, setSyncId] = useState<string | null>(null);
  const [linkInput, setLinkInput] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');

  const refresh = () => setItems(loadReminders());

  useEffect(() => {
    refresh();
    setSyncId(getSyncId());
    if ('Notification' in window) setNotifState(Notification.permission);
    const h = () => refresh();
    window.addEventListener('reminders-changed', h);
    return () => window.removeEventListener('reminders-changed', h);
  }, []);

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

  function remove(id: string) {
    deleteReminder(id);
    recordDeletion(id);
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
    setSyncMsg('');
    const id = enableSync();
    const ok = await pushSync();
    setSyncId(id);
    setSyncMsg(ok ? 'Sync is on — use the ID below on your other devices.' : 'Sync ID created, but the server was unreachable.');
    setSyncBusy(false);
  }

  async function doLink() {
    const id = linkInput.trim();
    if (!id) return;
    setSyncBusy(true);
    setSyncMsg('');
    enableSync(id);
    const ok = (await pullSync()) && (await pushSync());
    setSyncId(getSyncId());
    refresh();
    setLinkInput('');
    setSyncMsg(ok ? 'Linked — reminders merged from your other device.' : 'Linked, but the server was unreachable.');
    setSyncBusy(false);
  }

  async function doSyncNow() {
    setSyncBusy(true);
    const ok = (await pushSync()) && (await pullSync());
    refresh();
    setSyncMsg(ok ? 'Synced.' : 'Server unreachable.');
    setSyncBusy(false);
  }

  function doDisableSync() {
    disableSync();
    setSyncId(null);
    setSyncMsg('');
  }

  const now = new Date();
  const open = items.filter((r) => !r.done);
  const doneItems = items.filter((r) => r.done);
  const sorted = [...open].sort((a, b) => {
    const aOver = !!a.dueAt && new Date(a.dueAt) < now;
    const bOver = !!b.dueAt && new Date(b.dueAt) < now;
    if (aOver !== bOver) return aOver ? -1 : 1;
    if (!a.dueAt && !b.dueAt) return 0;
    if (!a.dueAt) return 1;
    if (!b.dueAt) return -1;
    return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
  });

  return (
    <div className="reminders">
      <div className="rem-add">
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New reminder…" aria-label="Reminder title" />
        <input
          type="datetime-local"
          value={due}
          onChange={(e) => setDue(e.target.value)}
          aria-label="Due date and time"
        />
        <button className="add-btn" onClick={add} disabled={!title.trim()}>
          Add
        </button>
      </div>

      {notifState === 'default' && (
        <button className="text-btn" onClick={enableNotifs}>
          🔔 Enable due-reminder notifications
        </button>
      )}

      <div className="sync-bar">
        {!syncId ? (
          <>
            <button className="text-btn" onClick={doEnableSync} disabled={syncBusy}>
              🔄 Enable cross-device sync
            </button>
            <div className="sync-link">
              <input
                value={linkInput}
                onChange={(e) => setLinkInput(e.target.value)}
                placeholder="Paste sync ID from another device…"
                aria-label="Sync ID from another device"
              />
              <button className="text-btn" onClick={doLink} disabled={syncBusy || !linkInput.trim()}>
                Link
              </button>
            </div>
          </>
        ) : (
          <>
            <span className="sync-on">🔄 Sync on</span>
            <code className="sync-id" title="Share this ID with your other devices">
              {syncId.slice(0, 8)}…
            </code>
            <button
              className="text-btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(syncId);
                  setSyncMsg('Sync ID copied — paste it on your other device.');
                } catch {
                  setSyncMsg(`Sync ID: ${syncId}`);
                }
              }}
            >
              Copy ID
            </button>
            <button className="text-btn" onClick={doSyncNow} disabled={syncBusy}>
              Sync now
            </button>
            <button className="text-btn danger" onClick={doDisableSync}>
              Turn off
            </button>
          </>
        )}
      </div>
      {syncMsg && <div className="sync-msg">{syncMsg}</div>}

      {sorted.length === 0 && doneItems.length === 0 && (
        <div className="rem-empty">
          <p>Nothing here yet. Ask me in the chat — try “remind me to call Mom tomorrow at 6pm”.</p>
        </div>
      )}

      <ul className="rem-list">
        {sorted.map((r) => {
          const isOverdue = !!r.dueAt && new Date(r.dueAt) < now;
          return (
            <li key={r.id} className={`rem-card ${isOverdue ? 'overdue' : ''}`}>
              <button
                className="rem-check"
                onClick={() => toggle(r.id)}
                aria-label={`Mark "${r.title}" done`}
              >
                ○
              </button>
              <div className="rem-body">
                <div className="rem-title">{r.title}</div>
                <div className="rem-due">{isOverdue ? '⚠ Overdue · ' : ''}{fmtDue(r.dueAt)}</div>
                {r.notes && <div className="rem-notes">{r.notes}</div>}
                <div className="rem-cal">
                  <a
                    href={googleCalendarUrl(r)}
                    target="_blank"
                    rel="noreferrer"
                    className="cal-btn"
                    title="Add to Google Calendar"
                  >
                    🗓️ Google Calendar
                  </a>
                  <button className="cal-btn" onClick={() => downloadIcs(r)} title="Download .ics file">
                    ⬇️ .ics
                  </button>
                </div>
              </div>
              <button className="rem-del" onClick={() => remove(r.id)} aria-label={`Delete "${r.title}"`}>
                ✕
              </button>
            </li>
          );
        })}
      </ul>

      {doneItems.length > 0 && (
        <>
          <h3 className="rem-section">Done</h3>
          <ul className="rem-list">
            {doneItems.map((r) => (
              <li key={r.id} className="rem-card done">
                <button className="rem-check" onClick={() => toggle(r.id)} aria-label={`Reopen "${r.title}"`}>
                  ●
                </button>
                <div className="rem-body">
                  <div className="rem-title">{r.title}</div>
                </div>
                <button className="rem-del" onClick={() => remove(r.id)} aria-label={`Delete "${r.title}"`}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
