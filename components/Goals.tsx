'use client';

import { useEffect, useRef, useState } from 'react';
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
  forgetGoalDeletion,
  restoreGoal,
} from '@/lib/goals';
import { postAi } from '@/lib/aiClient';
import { pushSync } from '@/lib/sync';
import { filterByText, formatGoalDate } from '@/lib/goalView';
import { consumeStorageWriteError } from '@/lib/storageWrite';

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
    /* surfaced by the shared storage flag when goal writes fail; advice is optional */
  }
}

export default function Goals() {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [cadence, setCadence] = useState<GoalCadence>('weekly');
  const [advice, setAdvice] = useState<Record<string, { strategies: string[]; generatedAt: string }>>({});
  const [adviceBusy, setAdviceBusy] = useState<string | null>(null);
  const [adviceError, setAdviceError] = useState<{ id: string; message: string } | null>(null);
  const [noteFor, setNoteFor] = useState<Record<string, string>>({});
  const [query, setQuery] = useState('');
  const [storageError, setStorageError] = useState('');
  const [undo, setUndo] = useState<Goal | null>(null);
  const [ready, setReady] = useState(false);
  const adviceLock = useRef<string | null>(null);

  const refresh = () => {
    setGoals(loadGoals());
    if (consumeStorageWriteError()) {
      setStorageError("Couldn't save on this device. Free some space and try again.");
    }
  };

  useEffect(() => {
    refresh();
    setAdvice(loadAdvice());
    setReady(true);
    const h = () => refresh();
    window.addEventListener('goals-changed', h);
    return () => window.removeEventListener('goals-changed', h);
  }, []);

  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), 8000);
    return () => window.clearTimeout(t);
  }, [undo]);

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

  function remove(g: Goal) {
    deleteGoal(g.id);
    recordGoalDeletion(g.id);
    setUndo(g);
    void pushSync();
  }

  function undoDelete() {
    if (!undo) return;
    forgetGoalDeletion(undo.id);
    restoreGoal(undo);
    setUndo(null);
    void pushSync();
  }

  async function getStrategies(g: Goal, regen = false) {
    if (adviceLock.current) return;
    if (!regen && advice[g.id]) return;
    adviceLock.current = g.id;
    setAdviceBusy(g.id);
    setAdviceError(null);
    try {
      const res = await postAi(
        '/api/goals/advice',
        {
          goal: {
            title: g.title,
            description: g.description,
            targetDate: g.targetDate,
            cadence: g.cadence,
            checkins: g.checkins,
          },
        },
        { forceNew: regen }
      );
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = data?.error;
        throw new Error(
          code === 'NO_API_KEY'
            ? 'Add COMMANDCODE_API_KEY or OPENROUTER_API_KEY on the server to get strategies.'
            : code === 'AI_AUTH'
              ? 'The AI key was rejected. Check the server configuration.'
              : code === 'AI_SYNC_REQUIRED'
                ? 'Enable cross-device sync, then add that sync ID to AI_ALLOWED_SYNC_IDS.'
                : code === 'AI_NOT_ALLOWED'
                  ? 'Add this sync ID to AI_ALLOWED_SYNC_IDS on the server, then redeploy.'
                  : code === 'AI_DAILY_CAP'
                    ? "Today's AI limit is used up. Your goals are still saved on this device."
                    : code === 'AI_RATE_LIMITED' || code === 'AI_IN_PROGRESS'
                      ? 'Wait a moment and try again. That will not start a second paid request.'
                      : 'Could not get strategies. Try again in a moment.'
        );
      }
      if (!Array.isArray(data.strategies) || data.strategies.length === 0) {
        throw new Error('No strategies came back. Try again.');
      }
      const next = { ...loadAdvice(), [g.id]: { strategies: data.strategies, generatedAt: data.generatedAt } };
      saveAdvice(next);
      setAdvice(next);
    } catch (e: any) {
      setAdviceError({ id: g.id, message: e?.message || 'Could not get strategies.' });
    } finally {
      adviceLock.current = null;
      setAdviceBusy(null);
    }
  }

  const matched = filterByText(goals, query);
  const active = matched.filter((g) => !g.archived);
  const archived = matched.filter((g) => g.archived);
  const nothingHere = goals.length === 0;
  const noMatches = !nothingHere && active.length === 0 && archived.length === 0;

  return (
    <div className="reminders">
      <div className="goal-form">
        <input
          placeholder="New goal"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') create();
          }}
          aria-label="Goal title"
          autoComplete="off"
        />
        <input
          placeholder="Why it matters (optional)"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          aria-label="Goal details"
        />
        <div className="goal-row">
          <input type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} aria-label="Target date" />
          <select value={cadence} onChange={(e) => setCadence(e.target.value as GoalCadence)} aria-label="Check-in cadence">
            {(Object.keys(CADENCE_LABEL) as GoalCadence[]).map((c) => (
              <option key={c} value={c}>
                {CADENCE_LABEL[c]}
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="add-btn" onClick={create} disabled={!title.trim()}>
          Add goal
        </button>
      </div>

      <label className="search-field">
        <span className="sr-only">Search goals</span>
        <input
          className="search-input"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search goals"
          aria-label="Search goals"
        />
      </label>

      {storageError && (
        <div className="notice" role="alert">
          <strong>Save failed.</strong>
          <p>{storageError}</p>
          <button type="button" className="text-btn" onClick={() => setStorageError('')}>
            Dismiss
          </button>
        </div>
      )}

      {undo && (
        <div className="undo" role="status">
          <span>Deleted “{undo.title}”.</span>
          <button type="button" className="text-btn" onClick={undoDelete}>
            Undo
          </button>
        </div>
      )}

      {!ready && (
        <div className="rem-empty" role="status">
          <h2>Loading goals…</h2>
        </div>
      )}
      {ready && nothingHere && (
        <div className="rem-empty">
          <h2>No goals yet</h2>
          <p>Add one above. You’ll get a gentle check-in on the cadence you pick — weekly, every two weeks, or monthly.</p>
        </div>
      )}
      {ready && noMatches && (
        <div className="rem-empty">
          <h2>Nothing matches</h2>
          <p>Try a different word.</p>
        </div>
      )}

      {active.length > 0 && (
        <ul className="rem-list">
          {active.map((g) => (
            <li key={g.id} className="rem-card">
              <div className="rem-body">
                <div className="rem-title">{g.title}</div>
                {g.description && <div className="rem-notes">{g.description}</div>}
                <div className="rem-due">
                  Next check-in: {formatGoalDate(g.nextCheckinAt)} · {CADENCE_LABEL[g.cadence]}
                  {g.targetDate ? ` · Target: ${formatGoalDate(g.targetDate)}` : ''}
                </div>
                <div className="checkin-row">
                  <input
                    placeholder="Progress note (optional)"
                    value={noteFor[g.id] || ''}
                    onChange={(e) => setNoteFor((m) => ({ ...m, [g.id]: e.target.value }))}
                    aria-label={`Progress note for ${g.title}`}
                  />
                  <button type="button" className="add-btn" onClick={() => checkin(g.id)}>
                    Log progress
                  </button>
                </div>
                {g.checkins.length > 0 && (
                  <div className="rem-notes checkin-log">
                    {g.checkins.slice(-3).reverse().map((c, i) => (
                      <div key={`${c.at}-${i}`}>
                        {formatGoalDate(c.at)}
                        {c.note ? ` — ${c.note}` : ''}
                      </div>
                    ))}
                  </div>
                )}
                <div className="rem-actions">
                  <button type="button" className="cal-btn" onClick={() => void getStrategies(g)} disabled={adviceBusy === g.id}>
                    {adviceBusy === g.id ? 'Thinking…' : advice[g.id] ? 'Strategies ready' : 'Get strategies'}
                  </button>
                  {advice[g.id] && (
                    <button type="button" className="cal-btn" onClick={() => void getStrategies(g, true)} disabled={adviceBusy === g.id}>
                      Refresh
                    </button>
                  )}
                  <button type="button" className="cal-btn" onClick={() => archive(g.id, true)}>
                    Archive
                  </button>
                  <button type="button" className="cal-btn danger" onClick={() => remove(g)}>
                    Delete
                  </button>
                </div>
                {adviceError?.id === g.id && (
                  <div className="notice" role="alert">
                    {adviceError.message}
                  </div>
                )}
                {adviceBusy === g.id && (
                  <p className="sync-msg" role="status">
                    Writing a few practical next steps…
                  </p>
                )}
                {advice[g.id] && (
                  <ol className="strategies">
                    {advice[g.id].strategies.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ol>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {archived.length > 0 && (
        <>
          <h3 className="section-label">Archived</h3>
          <ul className="rem-list">
            {archived.map((g) => (
              <li key={g.id} className="rem-card done">
                <div className="rem-body">
                  <div className="rem-title">{g.title}</div>
                  <div className="rem-actions">
                    <button type="button" className="cal-btn" onClick={() => archive(g.id, false)}>
                      Restore
                    </button>
                    <button type="button" className="cal-btn danger" onClick={() => remove(g)}>
                      Delete
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
