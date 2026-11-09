// Client-side due-reminder check. The Vercel Hobby cron only fires once a
// day, so this best-effort foreground check covers the gap while the app is
// open: it runs on mount, when the tab becomes visible, and on an interval.
// Uses the service worker's showNotification so alerts work even when the
// tab is backgrounded. Never throws.

import { loadReminders, markNotified, updateReminder } from './store';
import { loadGoals, advanceCheckin } from './goals';
import { rollForward } from './recurrence';

const SHOWN_KEY = 'remember.local-notified.v1';

function loadShown(): string[] {
  try {
    const raw = localStorage.getItem(SHOWN_KEY);
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveShown(ids: string[]): void {
  try {
    localStorage.setItem(SHOWN_KEY, JSON.stringify(ids));
  } catch {
    /* storage unavailable */
  }
}

async function showLocal(title: string, tag: string, url: string): Promise<boolean> {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;
    if (!('serviceWorker' in navigator)) return false;
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification('Remember', {
      body: title,
      tag,
      icon: '/icons/icon-192.png',
      data: { url },
    });
    return true;
  } catch {
    return false;
  }
}

let pending: Promise<void> | null = null;

/** Coalesce mount, visibility and timer checks so an alert cannot race itself. */
export function checkDueLocal(): Promise<void> {
  if (!pending) pending = runDueCheck().finally(() => { pending = null; });
  return pending;
}

async function runDueCheck(): Promise<void> {
  try {
    const now = Date.now();
    const shown = new Set(loadShown());
    let changed = false;
    for (const r of loadReminders()) {
      if (r.done || !r.dueAt || !(new Date(r.dueAt).getTime() <= now)) continue;
      if (r.recurrence) {
        // Recurring: notify once, then roll to the next occurrence.
        if (!(await showLocal(r.title, `reminder:${r.id}`, '/?tab=reminders'))) continue;
        updateReminder(r.id, { dueAt: rollForward(r.dueAt, r.recurrence, now) });
        continue;
      }
      const marker = `${r.id}:${r.dueAt}`;
      if (r.notified || shown.has(marker)) continue;
      if (!(await showLocal(r.title, `reminder:${r.id}:${r.dueAt}`, '/?tab=reminders'))) continue;
      markNotified(r.id);
      shown.add(marker);
      changed = true;
    }
    if (changed) saveShown([...shown]);

    // Goal check-ins: same cadence logic as the server cron — nudge once,
    // then roll the next check-in forward so it isn't daily nagging.
    const gshown = new Set(loadShown());
    let gchanged = false;
    for (const g of loadGoals()) {
      if (g.archived || !g.nextCheckinAt || !(new Date(g.nextCheckinAt).getTime() <= now)) continue;
      const marker = `goal:${g.id}:${g.nextCheckinAt}`;
      if (gshown.has(marker)) continue;
      if (!(await showLocal(`Goal check-in: ${g.title} — how's it going?`, marker, '/?tab=goals'))) continue;
      advanceCheckin(g.id, new Date(now));
      gshown.add(marker);
      gchanged = true;
    }
    if (gchanged) saveShown([...gshown]);
  } catch {
    /* best-effort — never break the app */
  }
}
