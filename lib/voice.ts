// Speech recognition + synthesis helpers built on the Web Speech API.
// Free, no API key needed. Works in Chrome / Edge / Android Chrome over HTTPS.

export type Listener = { promise: Promise<string | null>; abort: () => void };

function recognitionCtor(): any | null {
  if (typeof window === 'undefined') return null;
  const w = window as any;
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function voiceSupported(): boolean {
  return recognitionCtor() !== null;
}

/** Start at most one voice session. A second tap while the flag is set is ignored. */
export function claimVoiceSession(flag: { current: boolean }): boolean {
  if (flag.current) return false;
  flag.current = true;
  return true;
}

/** Listen once for a single utterance. Resolves with the transcript, or null if nothing heard. */
export function createListener(opts?: { lang?: string; timeoutMs?: number }): Listener {
  const Ctor = recognitionCtor();
  let abortFn = () => {};
  const promise = new Promise<string | null>((resolve) => {
    if (!Ctor) {
      resolve(null);
      return;
    }
    const rec = new Ctor();
    rec.lang = opts?.lang || 'en-US';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.continuous = false;
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        rec.stop();
      } catch {
        /* noop */
      }
      resolve(v);
    };
    const timer = setTimeout(() => finish(null), opts?.timeoutMs || 20000);
    abortFn = () => {
      finish(null);
      try {
        rec.abort();
      } catch {
        /* noop */
      }
    };
    rec.onresult = (e: any) => {
      const t = e.results?.[0]?.[0]?.transcript as string | undefined;
      finish(t && t.trim() ? t.trim() : null);
    };
    rec.onerror = () => finish(null);
    rec.onend = () => finish(null);
    try {
      rec.start();
    } catch {
      finish(null);
    }
  });
  return { promise, abort: () => abortFn() };
}

export function cancelSpeech(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* noop */
    }
  }
}

function pickVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;
  const en = voices.filter((v) => (v.lang || '').toLowerCase().startsWith('en'));
  const prefs = ['google us english', 'google uk english', 'natural', 'samantha', 'aria', 'jenny', 'david', 'zira'];
  for (const p of prefs) {
    const f = en.find((v) => v.name.toLowerCase().includes(p));
    if (f) return f;
  }
  return en.find((v) => v.lang.toLowerCase() === 'en-us') || en[0] || voices[0] || null;
}

/** Warm up the voice list (Chrome loads voices asynchronously). */
export async function ensureVoices(): Promise<void> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const synth = window.speechSynthesis;
  if (synth.getVoices().length > 0) return;
  await new Promise<void>((res) => {
    const t = setTimeout(res, 1500);
    try {
      synth.onvoiceschanged = () => {
        clearTimeout(t);
        res();
      };
    } catch {
      clearTimeout(t);
      res();
    }
  });
}

const CALENDAR_BOILERPLATE =
  /google calendar|calendar (?:link|button|download)|ics file|add (?:it|this|that) to your calendar/i;

/** Text that is safe and useful to read aloud, without links or calendar boilerplate. */
export function speechText(text: string): string {
  const withoutLinks = text.replace(/\.ics\b/gi, 'ics file')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label: string, url: string) =>
      CALENDAR_BOILERPLATE.test(label) || /calendar\.google\./i.test(url) ? '' : label
    )
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[*_#`>|]/g, '')
    .replace(/\n{2,}/g, '. ');
  const sentences = withoutLinks.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [];
  return sentences
    .filter((sentence) => !CALENDAR_BOILERPLATE.test(sentence))
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.!?])/g, '$1')
    .trim()
    .slice(0, 900);
}

/** Speak text aloud. Resolves when finished (or if speech is unavailable). */
export function speak(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve();
      return;
    }
    const synth = window.speechSynthesis;
    try {
      synth.cancel();
    } catch {
      /* noop */
    }
    const clean = speechText(text);
    if (!clean) {
      resolve();
      return;
    }
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    // Safety net in case onend never fires; generous enough to not cut speech off.
    const timer = setTimeout(done, Math.max(10000, clean.length * 160));
    const u = new SpeechSynthesisUtterance(clean);
    const v = pickVoice(synth.getVoices());
    if (v) u.voice = v;
    u.lang = (v && v.lang) || 'en-US';
    u.rate = 1.02;
    u.pitch = 1;
    u.onend = done;
    u.onerror = done;
    try {
      synth.speak(u);
    } catch {
      done();
    }
  });
}
