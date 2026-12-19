# Remember — AI Secretary

Reminder app and AI secretary chatbox with two-way voice conversation, ChatGPT-voice-mode style.

## What it does

- **Voice chat**: tap the orb and just talk. It listens, thinks, and talks back out loud. Tap the orb or "End voice chat" anytime to stop. Hands-free loop keeps the conversation going.
- **Text chat**: works like a normal chatbox too.
- **Reminders**: say "remind me to call Mom tomorrow at 6pm" and it's saved — with due-date notifications. Also add them manually in the Reminders tab.
- **AI secretary**: answers questions, keeps track of things you tell it to remember, lists what's on today.
- **Installable**: it's a PWA — "Add to Home Screen" on Android/iOS and it behaves like a native app.

## How it works

- Frontend: Next.js App Router + TypeScript, built for Cloudflare Workers with vinext, mobile-first dark UI.
- Voice in/out: Web Speech API — free, no extra keys. (Chrome/Edge, including Chrome on Android, over HTTPS.)
- Brain: Command Code (`deepseek/deepseek-v4.1-flash-fast` by default, override with `COMMANDCODE_MODEL`) with free-only OpenRouter fallback (`openrouter/free`) with function calling. The paid routes require your sync ID to be listed in `AI_ALLOWED_SYNC_IDS`. Reminder tools execute in the browser against localStorage. Turn on cross-device sync to keep a copy in your own KV store.
- Reminders, goals, and chat history persist in the browser. Sync is optional.

## Run it locally

```bash
npm install
cp .env.example .env.local   # then put your key in .env.local
npm run dev
```

Open http://localhost:3000. Voice features need Chrome/Edge; mic over `localhost` counts as secure, so it works locally.

## Deploy to Cloudflare Workers

The Cloudflare Worker serves the app and API routes. Its daily scheduled trigger calls `/api/push/check-due` at 13:00 UTC, matching the existing Vercel schedule. The Cloudflare setup keeps the current Upstash/Vercel KV compatible Redis store, so existing synced reminders and push registrations stay in the same database.

1. Set the Worker variables and secrets listed below in Cloudflare before routing production traffic.
2. Run `npm run build:vinext` to build locally, or connect the repository to Cloudflare Workers Builds.
3. Run `npm run deploy:vinext` from an authenticated Cloudflare CLI session.
4. Check `/api/health` and test sync, AI, and push on the Worker preview URL before adding `remember.harbourandmain.com` as a custom domain.

Cloudflare Worker variables/secrets: `COMMANDCODE_API_KEY`, `OPENROUTER_API_KEY`, `AI_ALLOWED_SYNC_IDS`, `COMMANDCODE_MODEL` (optional), `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET`, and one storage credential pair (`KV_REST_API_URL` + `KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`). The public VAPID key is returned by `/api/push/config`; it is not embedded in the build. The full AI allowlist sync ID is required before paid AI routes work.

The existing Vercel setup remains available as a fallback until the Cloudflare Worker and custom domain are verified.

## Legacy Vercel deployment

1. Get a Command Code API key and a free OpenRouter API key.
2. Go to https://vercel.com → **Add New → Project** → import `joshstebs/Remember-App`.
3. In Vercel: **Settings → Environment Variables** → add `COMMANDCODE_API_KEY` and `OPENROUTER_API_KEY` (and optionally `COMMANDCODE_MODEL`). After you enable sync in the app, also add `AI_ALLOWED_SYNC_IDS` with that full sync ID, then redeploy.
4. Open the deployed URL in Chrome on your phone → menu → **Add to Home Screen**.

That's it — full voice conversation from your home screen.

## Notes

- The app needs `COMMANDCODE_API_KEY` or `OPENROUTER_API_KEY` set on the server. Without it you'll see a setup notice in the chat.
- Paid AI also needs `AI_ALLOWED_SYNC_IDS` (your sync ID from the Reminders tab). Until that is set, chat and goal strategies refuse the request and do not call the model. Reminders, goals, and sync keep working.
- Command Code runs first; the free router is attempted once if the primary fails or is not configured. No paid fallback. Free providers may have rate limits and different data retention policies.
- Voice recognition/synthesis is done by the browser (Web Speech API). Quality depends on the device; on Android Chrome it uses Google's voices.
- Notifications for due reminders fire while the app/tab is open. For true background push, set up Web Push + the cron job below.

## Integrations

### Google Calendar
Every reminder has a **🗓️ Google Calendar** button (opens a pre-filled "add event" link, no sign-in needed by the app) and an **⬇️ .ics** download for Apple/Outlook calendars. In chat, ask the secretary to add something with a date and it will offer the calendar link.

### Push notifications (Web Push)
1. Generate VAPID keys: `node scripts/gen-vapid.mjs`
2. Add to env: `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (public), `VAPID_PRIVATE_KEY` (private), `VAPID_SUBJECT=mailto:you@example.com`.
3. Tap the 🔔 bell in the app header to subscribe, then **Test** to verify.
4. For background delivery when the app is closed: connect Vercel KV (see below) and keep the `vercel.json` cron — once daily at 9am EDT on the Hobby plan, `/api/push/check-due` pushes due reminders to subscribed devices. While the app is open, a client-side checker also fires due reminders (on load, when the tab becomes visible, and every 60s). Set `CRON_SECRET` in env (Vercel auto-provides it for cron jobs) to harden the endpoint. If `CRON_SECRET` is unset in production, the endpoint runs in degraded mode: the scheduled cron is allowed through, throttled to one due-scan per 15 minutes (tracked in your KV store) so stray hits can't spam pushes.

### Cross-device sync
1. Create the store: Vercel dashboard → your team → **Storage** → scroll to **Marketplace Database Providers** → **Upstash** → create a Redis database (any name, pick a region near you). If you see a native **KV** card instead, that works too.
2. When prompted, **connect it to the `remember-app` project** — this adds the env vars automatically (`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`, or `KV_REST_API_URL` / `KV_REST_API_TOKEN`).
3. Redeploy the project so the new env vars take effect.
4. In the Reminders tab tap **🔄 Enable cross-device sync** — you'll get a sync ID.
5. On the other device, paste that ID into **Link** and the lists merge (per-reminder newest-wins; deletions are preserved).
6. Without a store configured, sync/push APIs use in-memory storage **in local dev only**. In production they return `503 SYNC_STORAGE_MISSING` with instructions — see "Audit follow-ups" below.

Privacy note: synced reminders are stored as-is in your own KV store so the server can check due dates for push. If you'd rather keep everything on-device, just don't enable sync.

## Audit follow-ups

Changes from the Sept 2026 audit (Atlas recommendations), kept as a personal utility:

- **Production storage is required.** Sync and push APIs no longer silently fall back to in-memory storage in production — they throw `StorageNotConfiguredError` and return `503 { error: 'SYNC_STORAGE_MISSING', detail }` naming the env vars to set (`KV_REST_API_URL`/`KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`). The in-memory fallback is dev-only. After deploying, hit `/api/health` to confirm: it reports `{ storage: 'kv'|'memory'|'missing', push: 'configured'|'missing', cronSecret: boolean, aiAllowlist: boolean, env }` without leaking secret values.
- **Cron endpoint: secret + degraded mode.** When `CRON_SECRET` is set, `/api/push/check-due` requires the bearer token (401 otherwise). When it's unset in production, the endpoint runs in degraded mode so the daily Vercel Cron still works: the scan is allowed through but throttled to one run per 15 minutes (last-run timestamp in durable KV storage), preventing push spam from stray hits. `/api/health` reports `cronMode: 'secret'|'degraded'` alongside `cronSecret`.
- **Recurring reminders.** `create_reminder` accepts `recurrence: 'daily'|'weekly'` ("remind me every morning"), and there's a new `update_reminder` tool for editing title/due date/notes/recurrence by id or unambiguous title. After a push fires for a recurring reminder, the cron rolls its due date forward so the next occurrence fires; the foreground checker does the same.
- **Voice state machine + tests.** Voice UI state is a pure reducer (`lib/voiceMachine.ts`: idle → listening → thinking → speaking) with screen-reader announcements ("Listening…", "Thinking…", "Speaking — tap to stop"). Orb colors: blue pulse = listening, amber spin = thinking, green pulse = speaking. Run `npm test` (vitest) — covers every voice transition plus `rollForward` for recurrence. Note: the orb **stops** the voice session; there is no true barge-in.
- **Client-side due-check.** `lib/dueCheck.ts` fires due reminders via the service worker while the app is open (mount, tab-visible, every 60s) — covers the gap left by the daily Hobby cron.
- **Device management.** The 🔔 bell has a **Devices** list showing registered push devices (endpoint tail only, never full endpoints) with a Remove button per device (`GET /api/push/devices`, `POST /api/push/unsubscribe` with `targetDeviceId`).

### Paid AI access

`/api/chat` and `/api/goals/advice` are the only routes that call the AI providers. They accept the sync ID you already use for cross-device sync (`X-Remember-Sync-Id`) and allow the call only when that ID is listed in `AI_ALLOWED_SYNC_IDS`. There is no separate login. An ID that is not on the list, including one a stranger just made up, is rejected before the model is called.

The same KV store used for sync keeps the cost guards:

- 200 model calls per sync ID per UTC day (`AI_DAILY_CALL_CAP`)
- 40 calls per sync ID per 10 minutes (`AI_WINDOW_LIMIT`)
- 60 calls per IP per 10 minutes (`AI_IP_WINDOW_LIMIT`)
- output capped at 1024 tokens, combined provider timeout 20 seconds, with at most one primary and one free fallback attempt; the SDK does not retry
- each browser attempt sends an `Idempotency-Key`; a retry of that attempt returns the stored result instead of calling the model again

In production these counters require the KV store. If it is missing, the AI routes return `503` and do not call the model. `/api/health` reports `aiAllowlist: true|false` and never includes the sync ID or any secret.

Set `AI_ALLOWED_SYNC_IDS` in the host's environment. Do not prefix it with `NEXT_PUBLIC_` or `VITE_`. Copy the full sync ID (Reminders → copy), not the shortened label.

Deliberately deferred (future work): Google OAuth calendar integration, encrypted cloud backup, AI provider/model picker, full accounts. The sync ID remains the capability for reminders. Anyone who has that ID can still read and write that dataset.

## Roadmap ideas

- Choice of AI provider / voice
- Native share-target integration

## Project structure

```
app/
  page.tsx            Tab shell (Chat / Reminders) + due-reminder checker
  layout.tsx          Metadata, PWA manifest, service worker registration
  globals.css         All styles (dark, mobile-first)
  api/chat/route.ts   AI provider proxy; allowlisted sync ID, limits, idempotency
  api/sync/route.ts   Cross-device sync storage (merge by updatedAt)
  api/health/route.ts Deployment health check (storage/push/cron status, no secrets)
  api/push/subscribe|unsubscribe|test|check-due|devices   Web Push endpoints + device list
components/
  Chat.tsx            Chat UI + voice-mode state machine (useReducer)
  Reminders.tsx       Reminder list + manual add form + calendar buttons + sync UI
  PushBell.tsx        Push subscribe toggle + device management in the header
lib/
  voice.ts            Speech recognition + synthesis helpers
  voiceMachine.ts     Pure voice state reducer (unit-tested)
  chat.ts             Agentic loop (API call → run tools → repeat)
  tools.ts            Reminder + calendar-link tool definitions + local execution
  store.ts            localStorage reminder store (incl. recurrence + updateReminder)
  recurrence.ts       rollForward for daily/weekly reminders (unit-tested)
  dueCheck.ts         Foreground due-reminder check via service worker
  calendar.ts         Google Calendar links + .ics download
  sync.ts             Sync client (ID, push/pull/merge, tombstones)
  push.ts             Push client (subscribe/unsubscribe/test/devices)
  kv.ts               Server storage (Vercel KV/Upstash; dev-only memory fallback)
  webpush.ts          Server Web Push sender (VAPID)
lib/__tests__/       vitest suites: voiceMachine, recurrence (`npm test`)
public/
  manifest.webmanifest, sw.js (incl. push handlers), icons/
scripts/
  gen-vapid.mjs       Generate VAPID keys for Web Push
vercel.json           Cron: /api/push/check-due daily 9am EDT (Hobby limit)
```
