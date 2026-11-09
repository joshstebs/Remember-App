// Cron endpoint: find due, un-notified reminders in every synced dataset and
// push them to that dataset's subscribed devices. Called by Vercel Cron
// (sends Authorization: Bearer $CRON_SECRET) or manually with ?secret=.
//
// When CRON_SECRET is set, a matching bearer token (or ?secret=) is required.
// When CRON_SECRET is NOT set in production, the endpoint runs in degraded
// mode instead of 401ing: the scheduled cron has no token to present, so the
// scan is allowed but throttled to at most one run per DEGRADED_MIN_INTERVAL_MS
// (tracked in durable storage), so stray hits can't spam pushes.

import {
  sGet,
  sSet,
  sUpdate,
  sAcquireLease,
  sReleaseLease,
  sKeys,
  syncKey,
  notifiedKey,
  isStorageNotConfigured,
  storageMissingResponse,
  type SyncRecord,
} from '@/lib/kv';
import { getWebPush } from '@/lib/webpush';
import { rollForward } from '@/lib/recurrence';
import { nextCheckinFrom, type GoalCadence } from '@/lib/goals';
import { isSafePushEndpoint } from '@/lib/pushEndpoint';

export const dynamic = 'force-dynamic';

// In degraded mode (no CRON_SECRET in production) at most one due-scan may
// run per interval, so random hits can't trigger pushes in a tight loop. The
// scheduled Vercel Cron runs once daily, well outside this window.
const DEGRADED_MIN_INTERVAL_MS = 15 * 60 * 1000;
const CRON_LAST_CHECK_KEY = 'remember:cron:last-check-due';
const CRON_LEASE_KEY = 'remember:cron:check-due-lease';
const CRON_LEASE_SECONDS = 15 * 60;

function authorized(req: Request, secret: string): boolean {
  const url = new URL(req.url);
  if (url.searchParams.get('secret') === secret) return true;
  return req.headers.get('authorization') === `Bearer ${secret}`;
}

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;

  // CRON_SECRET is set: require the valid token (?secret= or Bearer) as before.
  if (secret && !authorized(req, secret)) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  // CRON_SECRET is unset in production: degraded mode. The scheduled cron has
  // no token to present, so allow the scan but throttle it via a durable
  // last-run timestamp. Dev keeps the original no-secret convenience.
  const degraded = !secret && process.env.NODE_ENV === 'production';

  const wp = getWebPush();
  if (!wp) return Response.json({ error: 'Push not configured (VAPID keys missing).' }, { status: 503 });

  let leaseToken: string | null = null;
  try {
    const token = crypto.randomUUID();
    if (!(await sAcquireLease(CRON_LEASE_KEY, token, CRON_LEASE_SECONDS))) {
      return Response.json({ ok: true, skipped: 'already-running' }, { status: 202 });
    }
    leaseToken = token;
    if (degraded) {
      const last = (await sGet<number>(CRON_LAST_CHECK_KEY)) ?? 0;
      const remaining = DEGRADED_MIN_INTERVAL_MS - (Date.now() - last);
      if (remaining > 0) {
        return Response.json(
          {
            ok: true,
            throttled: true,
            cronMode: 'degraded-no-secret',
            retryAfterMs: remaining,
          },
          { status: 429 }
        );
      }
    }

    const now = Date.now();
    let checked = 0;
    let notified = 0;
    let goalCheckins = 0;

    // Scan sync datasets AND per-device registrations. Subscriptions created
    // before sync was ensured live under remember:device:* — the daily scan
    // must not be blind to them the way it was before this fix.
    const keySet = new Set<string>();
    for (const pattern of ['remember:sync:*', 'remember:device:*']) {
      for (const k of await sKeys(pattern)) keySet.add(k);
    }

    for (const key of keySet) {
      const rec = await sGet<SyncRecord>(key);
      if (!rec || !rec.subscriptions.length) continue;
      const original = structuredClone(rec);
      checked++;
      const id = key.slice(key.startsWith('remember:sync:') ? 'remember:sync:'.length : 'remember:device:'.length);
      const doneIds = (await sGet<string[]>(notifiedKey(id))) || [];
      const due = rec.reminders.filter(
        (r) => !r.done && r.dueAt && new Date(r.dueAt).getTime() <= now &&
          (r.recurrence || (!r.notified && !doneIds.includes(`${r.id}:${r.dueAt}`) &&
            !(r.notified === undefined && doneIds.includes(r.id))))
      );
      const dueGoals = (rec.goals || []).filter(
        (g) => !g.archived && g.nextCheckinAt && new Date(g.nextCheckinAt).getTime() <= now
      );
      if (!due.length && !dueGoals.length) continue;

      if (due.length) {
        const titles = due.map((r) => r.title);
        const payload = JSON.stringify({
          title: due.length === 1 ? 'Reminder due' : `${due.length} reminders due`,
          body: titles.slice(0, 3).join(' • ') + (titles.length > 3 ? ` (+${titles.length - 3} more)` : ''),
          url: '/',
        });

        const alive: typeof rec.subscriptions = [];
        let sent = 0;
        for (const s of rec.subscriptions) {
          if (!isSafePushEndpoint(s.subscription?.endpoint)) continue;
          try {
            await wp.sendNotification(s.subscription as any, payload);
            alive.push(s);
            sent++;
          } catch (e: any) {
            const code = e?.statusCode;
            if (code === 404 || code === 410) continue; // expired subscription — drop it
            alive.push(s);
          }
        }
        rec.subscriptions = alive;

        // If the push failed on every subscription, don't mark anything
        // notified — a later scan retries instead of silently dropping it.
        if (sent > 0) {

          // Recurring reminders roll forward to their next occurrence instead of
          // being marked as done; non-recurring ones join the notified list.
          const nextDone = [...doneIds];
          const nowIso = new Date().toISOString();
          for (const r of due) {
            if (r.recurrence && r.dueAt) {
              r.dueAt = rollForward(r.dueAt, r.recurrence, now);
              r.updatedAt = nowIso;
              const i = nextDone.indexOf(r.id);
              if (i >= 0) nextDone.splice(i, 1);
            } else {
              const marker = `${r.id}:${r.dueAt}`;
              if (!nextDone.includes(marker)) nextDone.push(marker);
              r.notified = true;
              r.updatedAt = nowIso;
            }
          }
          const removed = doneIds.filter((marker) => !nextDone.includes(marker));
          const added = nextDone.filter((marker) => !doneIds.includes(marker));
          await sUpdate<string[]>(notifiedKey(id), (current) =>
            [...new Set([...(current || []).filter((marker) => !removed.includes(marker)), ...added])]
          );
          notified += due.length;
        }
      }

      // Goal check-ins: periodic nudges, not daily alarms. When a goal's
      // nextCheckinAt passes, push one "how's it going?" nudge and roll the
      // next check-in forward by its cadence.
      if (dueGoals.length) {
        const goalPayload = JSON.stringify({
          title: dueGoals.length === 1 ? 'Goal check-in' : `${dueGoals.length} goal check-ins`,
          body:
            dueGoals
              .slice(0, 3)
              .map((g) => `How's "${g.title}" going?`)
              .join(' ') + (dueGoals.length > 3 ? ` (+${dueGoals.length - 3} more)` : ''),
          url: '/?tab=goals',
        });
        const alive: typeof rec.subscriptions = [];
        let sent = 0;
        for (const s of rec.subscriptions) {
          if (!isSafePushEndpoint(s.subscription?.endpoint)) continue;
          try {
            await wp.sendNotification(s.subscription as any, goalPayload);
            alive.push(s);
            sent++;
          } catch (e: any) {
            const code = e?.statusCode;
            if (code === 404 || code === 410) continue; // expired subscription — drop it
            alive.push(s);
          }
        }
        rec.subscriptions = alive;
        // Same rule as reminders: if every push failed, retry on a later
        // scan instead of silently skipping the check-in.
        if (sent > 0) {
          const nowIso = new Date().toISOString();
          for (const g of dueGoals) {
            g.nextCheckinAt = nextCheckinFrom(new Date(now), (g.cadence || 'weekly') as GoalCadence).toISOString();
            g.updatedAt = nowIso;
          }
          goalCheckins += dueGoals.length;
        }
      }
      // Merge the notification effects into the latest record. A user edit or
      // deletion made during the network send must win over this snapshot.
      await sUpdate<SyncRecord>(key, (current) => {
        if (!current) return undefined;
        const mergeItems = <T extends { id: string }>(latest: T[], before: T[], after: T[]): T[] => {
          const oldById = new Map(before.map((item) => [item.id, item]));
          const newById = new Map(after.map((item) => [item.id, item]));
          return latest.map((item) => {
            const old = oldById.get(item.id);
            const next = newById.get(item.id);
            return old && next && JSON.stringify(item) === JSON.stringify(old) ? next : item;
          });
        };
        const expired = original.subscriptions.filter((entry) =>
          !rec.subscriptions.some((alive) => JSON.stringify(alive) === JSON.stringify(entry))
        );
        return {
          ...current,
          reminders: mergeItems(current.reminders, original.reminders, rec.reminders),
          goals: mergeItems(current.goals || [], original.goals || [], rec.goals || []),
          subscriptions: current.subscriptions.filter((entry) =>
            !expired.some((old) => JSON.stringify(old) === JSON.stringify(entry))
          ),
        };
      });
    }

    if (degraded) await sSet(CRON_LAST_CHECK_KEY, Date.now());

    return Response.json({
      ok: true,
      checked,
      notified,
      goalCheckins,
      ...(degraded ? { cronMode: 'degraded-no-secret' } : {}),
    });
  } catch (e) {
    if (isStorageNotConfigured(e)) return storageMissingResponse();
    throw e;
  } finally {
    if (leaseToken) {
      try { await sReleaseLease(CRON_LEASE_KEY, leaseToken); }
      catch (error) { console.error('Failed to release due-scan lease', error); }
    }
  }
}

