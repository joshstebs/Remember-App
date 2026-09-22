// Cron endpoint: find due, un-notified reminders in every synced dataset and
// push them to that dataset's subscribed devices. Called by Vercel Cron
// (sends Authorization: Bearer $CRON_SECRET) or manually with ?secret=.

import {
  sGet,
  sSet,
  sKeys,
  syncKey,
  notifiedKey,
  isStorageNotConfigured,
  storageMissingResponse,
  type SyncRecord,
} from '@/lib/kv';
import { getWebPush } from '@/lib/webpush';
import { rollForward } from '@/lib/recurrence';

export const dynamic = 'force-dynamic';

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    // No secret configured: dev convenience only. In production this endpoint
    // must require CRON_SECRET — otherwise anyone could trigger pushes.
    return process.env.NODE_ENV !== 'production';
  }
  const url = new URL(req.url);
  if (url.searchParams.get('secret') === secret) return true;
  return req.headers.get('authorization') === `Bearer ${secret}`;
}

export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  const wp = getWebPush();
  if (!wp) return Response.json({ error: 'Push not configured (VAPID keys missing).' }, { status: 503 });

  try {
    const now = Date.now();
    let checked = 0;
    let notified = 0;

    for (const key of await sKeys('remember:sync:*')) {
      const rec = await sGet<SyncRecord>(key);
      if (!rec || !rec.subscriptions.length) continue;
      checked++;
      const id = key.split(':').pop() as string;
      const doneIds = (await sGet<string[]>(notifiedKey(id))) || [];
      const due = rec.reminders.filter(
        (r) => !r.done && r.dueAt && new Date(r.dueAt).getTime() <= now && !doneIds.includes(r.id)
      );
      if (!due.length) continue;

      const titles = due.map((r) => r.title);
      const payload = JSON.stringify({
        title: due.length === 1 ? 'Reminder due' : `${due.length} reminders due`,
        body: titles.slice(0, 3).join(' • ') + (titles.length > 3 ? ` (+${titles.length - 3} more)` : ''),
        url: '/',
      });

      const alive: typeof rec.subscriptions = [];
      for (const s of rec.subscriptions) {
        try {
          await wp.sendNotification(s.subscription as any, payload);
          alive.push(s);
        } catch (e: any) {
          const code = e?.statusCode;
          if (code === 404 || code === 410) continue; // expired subscription — drop it
          alive.push(s);
        }
      }
      rec.subscriptions = alive;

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
        } else if (!nextDone.includes(r.id)) {
          nextDone.push(r.id);
        }
      }
      await sSet(key, rec);
      await sSet(notifiedKey(id), nextDone);
      notified += due.length;
    }

    return Response.json({ ok: true, checked, notified });
  } catch (e) {
    if (isStorageNotConfigured(e)) return storageMissingResponse();
    throw e;
  }
}
