'use client';

import { useEffect, useState } from 'react';
import {
  Goal,
  GoalCadence,
  CADENCE_LABEL,
  loadGoals,
  addGoal,
  updateGoal,
  logCheckin,
  deleteGoal,
  recordGoalDeletion,
} from '@/lib/goals';
import { pushSync } from '@/lib/sync';

const ADVICE_KEY = 'remember.goal-advice.v1';

function loadAdvice(): Record<string, { strategies: string[]; generatedAt: string }> {
  try {
    const o = JSON.parse(localStorage.getItem(ADVICE_KEY) || '{}');
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
}

function saveAdvice(m: Record<string, { strategies: string[]; generatedAt: string }>): void {
  try {
    localStorage.setItem(ADVICE_KEY, JSON.stringify(m));
  } catch {
    /* noop */
  }
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  const now = new Date();
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const diffDays = Math.round((d.getTime() - now.getTime()) / 86400000);
  const date = d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  if (sameDay(d, now)) return `Today`;
  if (diffDays === 1) return `Tomorrow`;
  if (diffDays < 0) return `${date} (overdue)`;
  if (diffDays <= 7) return `${date} (in ${diffDays}d)`;
  return date;
}

export default function Goals() {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [cadence, setCadence] = useState<GoalCadence>('weekly');
  const [advice, setAdvice] = useState<Record<string, { strategies: string[]; generatedAt: string }>>({});
  const [adviceBusy, setAdviceBusy] = useState<string | null>(null);
  const [adviceError, setAdviceError] = useState<string | null>(null);
  const [noteFor, setNoteFor] = useState<Record<string, string>>({});

  const refresh = () => setGoals(loadGoals());

  useEffect(() => {
    refresh();
    setAdvice(loadAdvice());
    const h = () => refresh();
    window.addEventListener('goals-changed', h);
    return () => window.removeEventListener('goals-changed', h);
  }, []);

  function create() {
    const t = title.trim();
    if (!t) return;
    addGoal({
      title: t,
      description: description.trim() || undefined,
      targetDate: targetDate ? new Date(targetDate).toISOString() : null,
      cadence,
    });
    setTitle('');
    setDescription('');
    setTargetDate('');
    setCadence('weekly');
    void pushSync();
  }

  function checkin(id: string) {
    const note = (noteFor[id] || '').trim();
    logCheckin(id, note || undefined);
    setNoteFor((m) => ({ ...m, [id]: '' }));
    void pushSync();
  }

  function archive(id: string, to: boolean) {
    updateGoal(id, { archived: to });
    void pushSync();
  }

  function remove(id: string) {
    deleteGoal(id);
    recordGoalDeletion(id);
    void pushSync();
  }

  async function getStrategies(g: Goal, regen = false) {
    if (!regen && advice[g.id]) return;
    setAdviceBusy(g.id);
    setAdviceError(null);
    try {
      const res = await fetch('/api/goals/advice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          goal: {
            title: g.title,
            description: g.description,
            targetDate: g.targetDate,
            cadence: g.cadence,
            checkins: g.checkins,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'AI request failed.');
      const next = { ...loadAdvice(), [g.id]: { strategies: data.strategies, generatedAt: data.generatedAt } };
      saveAdvice(next);
      setAdvice(next);
    } catch (e: any) {
      setAdviceError(e?.message || 'Could not get strategies.');
    } finally {
      setAdviceBusy(null);
    }
  }

  const active = goals.filter((g) => !g.archived);
  const archived = goals.filter((g) => g.archived);

  return (
    <div className="reminders">
      <div className="rem-section">
        <div className="rem-add">
          <input
            placeholder="New goal — e.g. Pay down my line of credit"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="Goal title"
          />
          <input
            placeholder="Why it matters / details (optional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            aria-label="Goal details"
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              aria-label="Target date (optional)"
              style={{ flex: 1 }}
            />
            <select value={cadence} onChange={(e) => setCadence(e.target.value as GoalCadence)} aria-label="Check-in cadence">
              {(Object.keys(CADENCE_LABEL) as GoalCadence[]).map((c) => (
                <option key={c} value={c}>
                  {CADENCE_LABEL[c]}
                </option>
              ))}
            </select>
          </div>
          <button className="add-btn" onClick={create} disabled={!title.trim()}>
            Add goal
          </button>
        </div>
      </div>

      {active.length === 0 && archived.length === 0 && (
        <div className="rem-empty">No goals yet. Add one above — you'll get a gentle check-in on the cadence you pick.</div>
      )}

      {active.length > 0 && (
        <div className="rem-section">
          <div className="rem-list">
            {active.map((g) => (
              <div key={g.id} className="rem-card">
                <div className="rem-body">
                  <div className="rem-title">{g.title}</div>
                  {g.description && <div className="rem-notes">{g.description}</div>}
                  <div className="rem-due">
                    Next check-in: {fmtDate(g.nextCheckinAt)} · {CADENCE_LABEL[g.cadence]}
                    {g.targetDate ? ` · Target: ${fmtDate(g.targetDate)}` : ''}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                    <input
                      placeholder="Progress note (optional)"
                      value={noteFor[g.id] || ''}
                      onChange={(e) => setNoteFor((m) => ({ ...m, [g.id]: e.target.value }))}
                      aria-label="Progress note"
                      style={{ flex: 1 }}
                    />
                    <button className="add-btn" onClick={() => checkin(g.id)}>
                      Log progress
                    </button>
                  </div>
                  {g.checkins.length > 0 && (
                    <div className="rem-notes" style={{ marginTop: 8 }}>
                      {g.checkins.slice(-3).reverse().map((c, i) => (
                        <div key={i}>
                          ✓ {new Date(c.at).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                          {c.note ? ` — ${c.note}` : ''}
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="rem-cal" style={{ marginTop: 8 }}>
                    <button className="cal-btn" onClick={() => void getStrategies(g)} disabled={adviceBusy === g.id}>
                      {adviceBusy === g.id ? 'Thinking…' : advice[g.id] ? 'Strategies ✓' : 'Get strategies'}
                    </button>
                    {advice[g.id] && (
                      <button className="cal-btn" onClick={() => void getStrategies(g, true)} disabled={adviceBusy === g.id}>
                        Refresh
                      </button>
                    )}
                    <button className="cal-btn" onClick={() => archive(g.id, true)}>
                      Archive
                    </button>
                    <button className="cal-btn danger" onClick={() => remove(g.id)}>
                      Delete
                    </button>
                  </div>
                  {adviceError && adviceBusy === null && <div className="notice">{adviceError}</div>}
                  {advice[g.id] && (
                    <div style={{ marginTop: 8 }}>
                      {advice[g.id].strategies.map((s, i) => (
                        <div key={i} className="rem-notes" style={{ marginBottom: 4 }}>
                          <strong>{i + 1}.</strong> {s}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {archived.length > 0 && (
        <div className="rem-section">
          <h3 className="devices-title">Archived</h3>
          <div className="rem-list">
            {archived.map((g) => (
              <div key={g.id} className="rem-card">
                <div className="rem-body">
                  <div className="rem-title">{g.title}</div>
                  <div className="rem-cal" style={{ marginTop: 8 }}>
                    <button className="cal-btn" onClick={() => archive(g.id, false)}>
                      Restore
                    </button>
                    <button className="cal-btn danger" onClick={() => remove(g.id)}>
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
