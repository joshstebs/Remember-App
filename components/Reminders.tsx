'use client';

import { useEffect, useState } from 'react';
import { Reminder, loadReminders, addReminder, toggleReminder, deleteReminder } from '@/lib/store';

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

  const refresh = () => setItems(loadReminders());

  useEffect(() => {
    refresh();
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

  const now = new Date();
  const open = items.filter((r) => !r.done);
  const doneItems = items.filter((r) => r.done);
  const overdue = open.filter((r) => r.dueAt && new Date(r.dueAt) < now);
  const rest = open.filter((r) => !(r.dueAt && new Date(r.dueAt) < now));
  const sorted = [...overdue, ...rest].sort((a, b) => {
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
                onClick={() => toggleReminder(r.id)}
                aria-label={`Mark "${r.title}" done`}
              >
                ○
              </button>
              <div className="rem-body">
                <div className="rem-title">{r.title}</div>
                <div className="rem-due">{isOverdue ? '⚠ Overdue · ' : ''}{fmtDue(r.dueAt)}</div>
                {r.notes && <div className="rem-notes">{r.notes}</div>}
              </div>
              <button className="rem-del" onClick={() => deleteReminder(r.id)} aria-label={`Delete "${r.title}"`}>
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
                <button className="rem-check" onClick={() => toggleReminder(r.id)} aria-label={`Reopen "${r.title}"`}>
                  ●
                </button>
                <div className="rem-body">
                  <div className="rem-title">{r.title}</div>
                </div>
                <button className="rem-del" onClick={() => deleteReminder(r.id)} aria-label={`Delete "${r.title}"`}>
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
