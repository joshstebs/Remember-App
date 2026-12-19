'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { agentReply, loadChat, persistChat, ApiMsg, DisplayMsg } from '@/lib/chat';
import { createListener, speak, cancelSpeech, voiceSupported, ensureVoices, claimVoiceSession, Listener } from '@/lib/voice';
import { voiceReducer } from '@/lib/voiceMachine';

const SUGGESTIONS = [
  'Remind me to take out the trash tomorrow at 7am',
  "What's on my list today?",
  'Remember that my dentist is Dr. Chen',
];

export default function Chat() {
  const [messages, setMessages] = useState<DisplayMsg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [voiceOn, setVoiceOn] = useState(false);
  const [voiceState, dispatchVoice] = useReducer(voiceReducer, 'idle');
  const [ended, setEnded] = useState(false); // transient "Voice chat ended" announcement
  const [notice, setNotice] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const apiHistory = useRef<ApiMsg[]>([]);
  const voiceOnRef = useRef(false);
  const listenerRef = useRef<Listener | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const turnLock = useRef(false);

  useEffect(() => {
    const saved = loadChat();
    setMessages(saved);
    apiHistory.current = saved.map((m) => ({ role: m.role, content: m.text }));
    setHydrated(true);
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, voiceState]);

  useEffect(
    () => () => {
      voiceOnRef.current = false;
      try {
        listenerRef.current?.abort();
      } catch {
        /* noop */
      }
      cancelSpeech();
    },
    []
  );

  function pushDisplay(role: 'user' | 'assistant', text: string) {
    setMessages((prev) => persistChat([...prev, { role, text }]));
  }

  async function runTurn(text: string): Promise<string> {
    const trimmed = text.trim();
    if (!trimmed || turnLock.current) return '';
    turnLock.current = true;
    pushDisplay('user', trimmed);
    setBusy(true);
    setNotice(null);
    try {
      const { reply, history } = await agentReply(apiHistory.current, trimmed);
      apiHistory.current = history;
      const finalText = reply || "I'm here — what do you need?";
      pushDisplay('assistant', finalText);
      return finalText;
    } catch (e: any) {
      const msg = String((e && e.message) || 'Something went wrong.');
      setNotice(msg);
      const fallback = 'Sorry — I ran into a problem. Try again in a moment.';
      pushDisplay('assistant', fallback);
      return fallback;
    } finally {
      turnLock.current = false;
      setBusy(false);
    }
  }

  async function sendText() {
    const text = input.trim();
    if (!text || busy || turnLock.current || !hydrated) return;
    setInput('');
    await runTurn(text);
  }

  async function voiceLoop() {
    await ensureVoices();
    // Ask for notification permission so due reminders can alert while chatting.
    try {
      if ('Notification' in window && Notification.permission === 'default') {
        await Notification.requestPermission();
      }
    } catch {
      /* noop */
    }
    while (voiceOnRef.current) {
      dispatchVoice('START'); // idle -> listening; no-op on later turns (already listening)
      const listener = createListener({ timeoutMs: 25000 });
      listenerRef.current = listener;
      const text = await listener.promise;
      listenerRef.current = null;
      if (!voiceOnRef.current) break;
      if (!text) {
        dispatchVoice('HEARD_NOTHING'); // keep listening
        continue;
      }
      dispatchVoice('HEARD_TEXT'); // listening -> thinking
      let reply = '';
      try {
        reply = await runTurn(text);
      } catch {
        dispatchVoice('ERROR'); // thinking -> listening
        reply = 'Sorry, I had trouble with that.';
      }
      if (!voiceOnRef.current) break;
      if (reply) {
        dispatchVoice('REPLY_READY'); // thinking -> speaking
        await speak(reply);
        dispatchVoice('SPEECH_DONE'); // speaking -> listening
      } else {
        dispatchVoice('REPLY_EMPTY'); // thinking -> listening
      }
    }
    dispatchVoice('STOP');
    setEnded(true);
  }

  function startVoice() {
    if (!voiceSupported()) {
      setNotice('VOICE_UNSUPPORTED');
      return;
    }
    if (!claimVoiceSession(voiceOnRef)) return;
    setVoiceOn(true);
    setNotice(null);
    setEnded(false);
    voiceLoop();
  }

  function stopVoice() {
    voiceOnRef.current = false;
    setVoiceOn(false);
    try {
      listenerRef.current?.abort();
    } catch {
      /* noop */
    }
    listenerRef.current = null;
    cancelSpeech();
    dispatchVoice('STOP');
    setEnded(true);
  }

  const voiceActive = voiceState !== 'idle';
  const orbLabel =
    voiceState === 'listening'
      ? 'Listening…'
      : voiceState === 'thinking'
        ? 'Thinking…'
        : voiceState === 'speaking'
          ? 'Speaking… tap to stop'
          : 'Tap to talk';

  // Screen-reader announcements for voice state changes. The orb stops the
  // whole voice session (no true barge-in), so the labels say "tap to stop".
  const voiceAnnouncement = voiceActive
    ? voiceState === 'listening'
      ? 'Listening…'
      : voiceState === 'thinking'
        ? 'Thinking…'
        : 'Speaking — tap to stop'
    : ended
      ? 'Voice chat ended'
      : '';

  return (
    <div className="chat">
      <div className="sr-only" aria-live="polite" role="status">
        {voiceAnnouncement}
      </div>
      {notice === 'NO_API_KEY' && (
        <div className="notice" role="alert">
          <strong>One-time setup needed.</strong>
          <p>
            Add your <code>COMMANDCODE_API_KEY or OPENROUTER_API_KEY</code> as an environment variable wherever this app is hosted (Vercel → Project
            Settings → Environment Variables), then redeploy. See the README for the 2-minute setup.
          </p>
        </div>
      )}
      {notice === 'AI_AUTH' && (
        <div className="notice" role="alert">
          <strong>The AI key was rejected.</strong>
          <p>Check COMMANDCODE_API_KEY or OPENROUTER_API_KEY on the server, then redeploy. Reminders already on this device are untouched.</p>
        </div>
      )}
      {notice === 'AI_REQUEST_FAILED' && (
        <div className="notice" role="alert">
          <strong>The secretary couldn&apos;t answer.</strong>
          <p>The AI service had a problem. Your reminders are still on this device. Try again in a moment.</p>
        </div>
      )}
      {notice === 'AI_SYNC_REQUIRED' && (
        <div className="notice" role="alert">
          <strong>Turn on sync to use the secretary.</strong>
          <p>
            Open Reminders, enable cross-device sync, and add that full sync ID to <code>AI_ALLOWED_SYNC_IDS</code> on
            the server. Reminders already on this device still work.
          </p>
        </div>
      )}
      {notice === 'AI_NOT_ALLOWED' && (
        <div className="notice" role="alert">
          <strong>This sync ID isn&apos;t allowed to use the AI.</strong>
          <p>
            Add the full sync ID from Reminders to <code>AI_ALLOWED_SYNC_IDS</code>, then redeploy. Your reminders are
            unchanged.
          </p>
        </div>
      )}
      {notice === 'AI_RATE_LIMITED' && (
        <div className="notice" role="alert">
          <strong>Too many requests.</strong>
          <p>Wait a minute, then try again. This pause keeps a retry from sending another paid request.</p>
        </div>
      )}
      {notice === 'AI_DAILY_CAP' && (
        <div className="notice" role="alert">
          <strong>Today&apos;s AI limit is used up.</strong>
          <p>Reminders and goals on this device still work. The secretary can answer again tomorrow.</p>
        </div>
      )}
      {notice === 'AI_IN_PROGRESS' && (
        <div className="notice" role="alert">
          <strong>That request is still running.</strong>
          <p>Wait a moment and try the same message again. Repeating it won&apos;t start a second paid call.</p>
        </div>
      )}
      {notice === 'VOICE_UNSUPPORTED' && (
        <div className="notice" role="alert">
          <strong>Voice needs Chrome.</strong>
          <p>
            The microphone only works in Chrome or Edge (including Chrome on Android) over a secure connection. You can
            still type below.
          </p>
        </div>
      )}
      {notice &&
        ![
          'NO_API_KEY',
          'AI_AUTH',
          'AI_REQUEST_FAILED',
          'VOICE_UNSUPPORTED',
          'AI_SYNC_REQUIRED',
          'AI_NOT_ALLOWED',
          'AI_RATE_LIMITED',
          'AI_DAILY_CAP',
          'AI_IN_PROGRESS',
        ].includes(notice) && (
        <div className="notice" role="alert">
          {notice}
        </div>
      )}

      <div className="messages">
        {!hydrated && (
          <div className="empty" role="status">
            <div className="empty-orb" aria-hidden />
            <h2>Loading your conversation…</h2>
          </div>
        )}
        {hydrated && messages.length === 0 && (
          <div className="empty">
            <div className="empty-orb" aria-hidden />
            <h2>Hey, I&apos;m Remember.</h2>
            <p>Your AI secretary. Talk to me or type — I&apos;ll keep track of reminders and things you want to remember.</p>
            <div className="chips">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="chip" onClick={() => runTurn(s)} disabled={busy || !hydrated}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            <div className="bubble">{m.text}</div>
          </div>
        ))}
        {busy && !voiceActive && (
          <div className="msg assistant">
            <div className="bubble typing">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className={`voice-panel ${voiceActive ? 'open' : ''}`}>
        <button
          className={`orb ${voiceState}`}
          onClick={() => (voiceActive ? stopVoice() : startVoice())}
          aria-label={voiceActive ? 'Stop voice chat' : 'Start voice chat'}
        >
          {voiceActive ? <span className="stop-icon" /> : <span className="mic-icon" aria-hidden>🎙</span>}
        </button>
        <div className="orb-label">{orbLabel}</div>
        {voiceActive && (
          <button className="text-btn" onClick={stopVoice}>
            End voice chat
          </button>
        )}
      </div>

      <div className="composer">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.repeat && !e.nativeEvent.isComposing) sendText();
          }}
          placeholder={hydrated ? 'Type a message…' : 'Loading…'}
          aria-label="Type a message"
          disabled={!hydrated}
          enterKeyHint="send"
          autoComplete="off"
          autoCapitalize="sentences"
          inputMode="text"
        />
        <button type="button" className="send-btn" onClick={sendText} disabled={!hydrated || busy || !input.trim()} aria-label="Send">
          ↑
        </button>
      </div>
    </div>
  );
}
