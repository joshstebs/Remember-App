// Local goal storage (localStorage), synced cross-device like reminders.
// A goal is a longer-horizon objective (e.g. "pay down my line of credit")
// with periodic AI-assisted check-ins, not daily reminders.

import { noteStorageWrite } from './storageWrite';

export type GoalCadence = 'weekly' | 'biweekly' | 'monthly';

export interface GoalCheckin {
  at: string; // ISO 8601
  note?: string;
}

export interface Goal {
  id: string;
  title: string;
  description?: string;
  targetDate?: string | null; // ISO 8601 or null
  cadence: GoalCadence;
  nextCheckinAt: string; // ISO 8601 — when the next periodic nudge should fire
  checkins: GoalCheckin[];
  archived: boolean;
  createdAt: string;
  updatedAt: string; // ISO 8601 — bumped on every change (used by sync merge)
}

const KEY = 'remember.goals.v1';
const DELETED_KEY = 'remember.goals.deleted.v1';

function uid(): string {
  return 'g' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/** Compute the next check-in instant after `from` for a cadence. Pure — unit-tested. */
export function nextCheckinFrom(from: Date, cadence: GoalCadence): Date {
  const d = new Date(from.getTime());
  if (cadence === 'weekly') d.setDate(d.getDate() + 7);
  else if (cadence === 'biweekly') d.setDate(d.getDate() + 14);
  else {
    // Set the day first so January 31 cannot overflow past February.
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + 1);
    const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, lastDay));
  }
  return d;
}

export const CADENCE_LABEL: Record<GoalCadence, string> = {
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
  monthly: 'Monthly',
};

function asGoal(raw: any): Goal | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) return null;
  const createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : '1970-01-01T00:00:00.000Z';
  const cadence: GoalCadence =
    raw.cadence === 'weekly' || raw.cadence === 'biweekly' || raw.cadence === 'monthly' ? raw.cadence : 'weekly';
  return {
    id: raw.id,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : 'Untitled',
    description: typeof raw.description === 'string' ? raw.description : undefined,
    targetDate: typeof raw.targetDate === 'string' ? raw.targetDate : null,
    cadence,
    nextCheckinAt: typeof raw.nextCheckinAt === 'string' ? raw.nextCheckinAt : createdAt,
    checkins: Array.isArray(raw.checkins) ? raw.checkins.filter((c: any) => c && typeof c.at === 'string') : [],
    archived: !!raw.archived,
    createdAt,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : createdAt,
  };
}

export function loadGoals(): Goal[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.map(asGoal).filter((g): g is Goal => !!g);
  } catch {
    return [];
  }
}

function persist(all: Goal[]): Goal[] {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
    noteStorageWrite(true);
  } catch {
    noteStorageWrite(false);
  }
  return all;
}

export function notifyGoalsChanged(): void {
  try {
    window.dispatchEvent(new Event('goals-changed'));
  } catch {
    /* noop */
  }
}

export function loadGoalDeletions(): Record<string, number> {
  try {
    const raw = localStorage.getItem(DELETED_KEY);
    const o = raw ? JSON.parse(raw) : {};
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
}

function saveGoalDeletions(d: Record<string, number>): void {
  try {
    localStorage.setItem(DELETED_KEY, JSON.stringify(d));
  } catch {
    /* noop */
  }
}

export function recordGoalDeletion(id: string): void {
  const d = loadGoalDeletions();
  d[id] = Date.now();
  saveGoalDeletions(d);
}

export function addGoal(input: {
  title: string;
  description?: string;
  targetDate?: string | null;
  cadence?: GoalCadence;
}): Goal {
  const all = loadGoals();
  const nowIso = new Date().toISOString();
  const cadence = input.cadence || 'weekly';
  const title = input.title.trim() || 'Untitled';
  const recent = all.find((g) => {
    if (g.archived || g.title !== title || g.cadence !== cadence) return false;
    const created = new Date(g.createdAt).getTime();
    return !isNaN(created) && Date.now() - created < 1500;
  });
  if (recent) return recent;
  const g: Goal = {
    id: uid(),
    title,
    description: input.description?.trim() || undefined,
    targetDate: input.targetDate || null,
    cadence,
    nextCheckinAt: nextCheckinFrom(new Date(), cadence).toISOString(),
    checkins: [],
    archived: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  all.push(g);
  persist(all);
  notifyGoalsChanged();
  return g;
}

/** Replace the whole goal list (used by sync merge). */
export function saveGoals(all: Goal[]): Goal[] {
  return persist(all);
}

export function setGoalDeletions(d: Record<string, number>): void {
  saveGoalDeletions(d);
}

export function updateGoal(id: string, patch: Partial<Pick<Goal, 'title' | 'description' | 'targetDate' | 'cadence' | 'archived'>>): Goal[] {
  const nowIso = new Date().toISOString();
  const all = loadGoals().map((g) => {
    if (g.id !== id) return g;
    const next: Goal = { ...g, updatedAt: nowIso };
    if (typeof patch.title === 'string' && patch.title.trim()) next.title = patch.title.trim();
    if (patch.description !== undefined) next.description = patch.description?.trim() || undefined;
    if (patch.targetDate !== undefined) next.targetDate = patch.targetDate;
    if (patch.cadence && patch.cadence !== g.cadence) {
      next.cadence = patch.cadence;
      next.nextCheckinAt = nextCheckinFrom(new Date(nowIso), patch.cadence).toISOString();
    }
    if (typeof patch.archived === 'boolean') next.archived = patch.archived;
    return next;
  });
  persist(all);
  notifyGoalsChanged();
  return all;
}

/** Log a progress check-in: records the note and advances the next check-in. */
export function logCheckin(id: string, note?: string): Goal[] {
  const nowIso = new Date().toISOString();
  const all = loadGoals().map((g) => {
    if (g.id !== id) return g;
    const checkins = [...g.checkins, { at: nowIso, ...(note?.trim() ? { note: note.trim() } : {}) }];
    return {
      ...g,
      checkins,
      nextCheckinAt: nextCheckinFrom(new Date(), g.cadence).toISOString(),
      updatedAt: nowIso,
    };
  });
  persist(all);
  notifyGoalsChanged();
  return all;
}

/** Advance a goal's next check-in without recording progress (used after a nudge fires). */
export function advanceCheckin(id: string, now: Date = new Date()): Goal[] {
  const all = loadGoals().map((g) =>
    g.id === id
      ? { ...g, nextCheckinAt: nextCheckinFrom(now, g.cadence).toISOString(), updatedAt: new Date().toISOString() }
      : g
  );
  persist(all);
  notifyGoalsChanged();
  return all;
}

export function deleteGoal(id: string): Goal[] {
  const all = loadGoals().filter((g) => g.id !== id);
  persist(all);
  notifyGoalsChanged();
  return all;
}

export function forgetGoalDeletion(id: string): void {
  const d = loadGoalDeletions();
  if (!(id in d)) return;
  delete d[id];
  saveGoalDeletions(d);
}

export function restoreGoal(goal: Goal): Goal[] {
  const all = loadGoals().filter((g) => g.id !== goal.id);
  all.push({ ...goal, updatedAt: new Date().toISOString() });
  persist(all);
  notifyGoalsChanged();
  return all;
}

