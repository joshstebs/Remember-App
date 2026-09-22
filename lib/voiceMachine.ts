// Pure voice-session state machine. This is the single source of truth for
// voice UI state — components/Chat.tsx dispatches events into it via
// useReducer, and the UI renders from the resulting state.
// Kept side-effect free so it can be unit-tested.

export type VoiceState = 'idle' | 'listening' | 'thinking' | 'speaking';

export type VoiceEvent =
  | 'START' // user started voice chat
  | 'STOP' // user (or the loop) ended voice chat — wins from any state
  | 'HEARD_TEXT' // recognizer produced a transcript
  | 'HEARD_NOTHING' // recognizer timed out / produced nothing — keep listening
  | 'REPLY_READY' // AI replied with text to speak
  | 'REPLY_EMPTY' // AI turn produced nothing speakable — back to listening
  | 'SPEECH_DONE' // TTS finished the reply
  | 'ERROR'; // something failed mid-turn — recover to listening

const TRANSITIONS: Partial<Record<VoiceState, Partial<Record<VoiceEvent, VoiceState>>>> = {
  idle: { START: 'listening' },
  listening: { HEARD_TEXT: 'thinking', HEARD_NOTHING: 'listening', ERROR: 'listening' },
  thinking: { REPLY_READY: 'speaking', REPLY_EMPTY: 'listening', ERROR: 'listening' },
  speaking: { SPEECH_DONE: 'listening' },
};

/** Reduce a voice event to the next state. Unknown combos leave state unchanged. */
export function voiceReducer(state: VoiceState, event: VoiceEvent): VoiceState {
  if (event === 'STOP') return 'idle';
  return TRANSITIONS[state]?.[event] ?? state;
}
