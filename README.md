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
- Voice recognition/synthesis is done by the browser (Web Speech API). Quality depends on the device; on Android Chrome it uses Google's voices.
- Notifications for due reminders fire while the app/tab is open. True background push is on the roadmap.

## Roadmap ideas

- Server database (multi-device sync)
- Background push notifications
- Calendar integration
- Choice of AI provider / voice

## Project structure

```
app/
  page.tsx            Tab shell (Chat / Reminders) + due-reminder checker
  layout.tsx          Metadata, PWA manifest, service worker registration
  globals.css         All styles (dark, mobile-first)
  api/chat/route.ts   OpenAI proxy with function calling
components/
  Chat.tsx            Chat UI + voice-mode state machine
  Reminders.tsx       Reminder list + manual add form
lib/
  voice.ts            Speech recognition + synthesis helpers
  chat.ts             Agentic loop (API call → run tools → repeat)
  tools.ts            Reminder tool definitions + local execution
  store.ts            localStorage reminder store
public/
  manifest.webmanifest, sw.js, icons/
```
