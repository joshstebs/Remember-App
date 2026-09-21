# Remember — AI Secretary

Reminder app and AI secretary chatbox with two-way voice conversation, ChatGPT-voice-mode style.

## What it does

- **Voice chat**: tap the orb and just talk. It listens, thinks, and talks back out loud. Tap again anytime to interrupt. Hands-free loop keeps the conversation going.
- **Text chat**: works like a normal chatbox too.
- **Reminders**: say "remind me to call Mom tomorrow at 6pm" and it's saved — with due-date notifications. Also add them manually in the Reminders tab.
- **AI secretary**: answers questions, keeps track of things you tell it to remember, lists what's on today.
- **Installable**: it's a PWA — "Add to Home Screen" on Android/iOS and it behaves like a native app.

## How it works

- Frontend: Next.js (App Router) + TypeScript, mobile-first dark UI.
- Voice in/out: Web Speech API — free, no extra keys. (Chrome/Edge, including Chrome on Android, over HTTPS.)
- Brain: OpenAI (`gpt-4o-mini` by default) with function calling. Reminder tools execute in the browser against localStorage, so your reminders stay on-device.
- Reminders + chat history persist in the browser. No database yet.

## Run it locally

```bash
npm install
cp .env.example .env.local   # then put your key in .env.local
npm run dev
```

Open http://localhost:3000. Voice features need Chrome/Edge; mic over `localhost` counts as secure, so it works locally.

## Put it on your phone (recommended)

1. Get an OpenAI API key: https://platform.openai.com/api-keys
2. Go to https://vercel.com → **Add New → Project** → import `joshstebs/Remember-App`.
3. In Vercel: **Settings → Environment Variables** → add `OPENAI_API_KEY` (and optionally `OPENAI_MODEL`), then redeploy.
4. Open the deployed URL in Chrome on your phone → menu → **Add to Home Screen**.

That's it — full voice conversation from your home screen.

## Notes

- The app needs `OPENAI_API_KEY` set on the server. Without it you'll see a setup notice in the chat.
- The AI model defaults to `gpt-5.6-luna` (cheap, supports tool calling); override with `OPENAI_MODEL`.
- Voice recognition/synthesis is done by the browser (Web Speech API). Quality depends on the device; on Android Chrome it uses Google's voices.
- Notifications for due reminders fire while the app/tab is open. For true background push, set up Web Push + the cron job below.

## Integrations

### Google Calendar
Every reminder has a **🗓️ Google Calendar** button (opens a pre-filled "add event" link, no sign-in needed by the app) and an **⬇️ .ics** download for Apple/Outlook calendars. In chat, ask the secretary to add something with a date and it will offer the calendar link.

### Push notifications (Web Push)
1. Generate VAPID keys: `node scripts/gen-vapid.mjs`
2. Add to env: `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (public), `VAPID_PRIVATE_KEY` (private), `VAPID_SUBJECT=mailto:you@example.com`.
3. Tap the 🔔 bell in the app header to subscribe, then **Test** to verify.
4. For background delivery when the app is closed: connect Vercel KV (see below) and keep the `vercel.json` cron — every 15 minutes `/api/push/check-due` pushes due reminders to subscribed devices. Set `CRON_SECRET` in env (Vercel auto-provides it for cron jobs).

### Cross-device sync
1. Create the store: Vercel dashboard → your team → **Storage** → scroll to **Marketplace Database Providers** → **Upstash** → create a Redis database (any name, pick a region near you). If you see a native **KV** card instead, that works too.
2. When prompted, **connect it to the `remember-app` project** — this adds the env vars automatically (`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`, or `KV_REST_API_URL` / `KV_REST_API_TOKEN`).
3. Redeploy the project so the new env vars take effect.
4. In the Reminders tab tap **🔄 Enable cross-device sync** — you'll get a sync ID.
5. On the other device, paste that ID into **Link** and the lists merge (per-reminder newest-wins; deletions are preserved).
6. Without a store configured, sync/push APIs run on in-memory storage — fine for local testing, but data is lost on redeploy.

Privacy note: synced reminders are stored as-is in your own KV store so the server can check due dates for push. If you'd rather keep everything on-device, just don't enable sync.

## Roadmap ideas

- Choice of AI provider / voice
- Native share-target integration

## Project structure

```
app/
  page.tsx            Tab shell (Chat / Reminders) + due-reminder checker
  layout.tsx          Metadata, PWA manifest, service worker registration
  globals.css         All styles (dark, mobile-first)
  api/chat/route.ts   OpenAI proxy with function calling (gpt-5.6-luna default)
  api/sync/route.ts   Cross-device sync storage (merge by updatedAt)
  api/push/subscribe|unsubscribe|test|check-due   Web Push endpoints
components/
  Chat.tsx            Chat UI + voice-mode state machine
  Reminders.tsx       Reminder list + manual add form + calendar buttons + sync UI
  PushBell.tsx        Push subscribe toggle in the header
lib/
  voice.ts            Speech recognition + synthesis helpers
  chat.ts             Agentic loop (API call → run tools → repeat)
  tools.ts            Reminder + calendar-link tool definitions + local execution
  store.ts            localStorage reminder store
  calendar.ts         Google Calendar links + .ics download
  sync.ts             Sync client (ID, push/pull/merge, tombstones)
  push.ts             Push client (subscribe/unsubscribe/test)
  kv.ts               Server storage (Vercel KV or in-memory fallback)
  webpush.ts          Server Web Push sender (VAPID)
public/
  manifest.webmanifest, sw.js (incl. push handlers), icons/
scripts/
  gen-vapid.mjs       Generate VAPID keys for Web Push
vercel.json           Cron: /api/push/check-due every 15 min
```
