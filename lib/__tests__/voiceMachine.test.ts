import { describe, expect, it } from 'vitest';
import { voiceReducer, type VoiceState, type VoiceEvent } from '../voiceMachine';

function run(events: VoiceEvent[], start: VoiceState = 'idle'): VoiceState {
  return events.reduce(voiceReducer, start);
}

describe('voiceReducer', () => {
  it('idle + START -> listening', () => {
    expect(voiceReducer('idle', 'START')).toBe('listening');
  });

  it('listening + HEARD_TEXT -> thinking', () => {
    expect(voiceReducer('listening', 'HEARD_TEXT')).toBe('thinking');
  });

  it('listening + HEARD_NOTHING stays listening', () => {
    expect(voiceReducer('listening', 'HEARD_NOTHING')).toBe('listening');
  });

  it('listening + ERROR recovers to listening', () => {
    expect(voiceReducer('listening', 'ERROR')).toBe('listening');
  });

  it('thinking + REPLY_READY -> speaking', () => {
    expect(voiceReducer('thinking', 'REPLY_READY')).toBe('speaking');
  });

  it('thinking + REPLY_EMPTY goes back to listening', () => {
    expect(voiceReducer('thinking', 'REPLY_EMPTY')).toBe('listening');
  });

  it('thinking + ERROR recovers to listening', () => {
    expect(voiceReducer('thinking', 'ERROR')).toBe('listening');
  });

  it('speaking + SPEECH_DONE -> listening', () => {
    expect(voiceReducer('speaking', 'SPEECH_DONE')).toBe('listening');
  });

  it('STOP returns to idle from every state', () => {
    const states: VoiceState[] = ['idle', 'listening', 'thinking', 'speaking'];
    for (const s of states) {
      expect(voiceReducer(s, 'STOP')).toBe('idle');
    }
  });

  it('unknown combos leave state unchanged', () => {
    const cases: Array<[VoiceState, VoiceEvent]> = [
      ['idle', 'HEARD_TEXT'],
      ['idle', 'REPLY_READY'],
      ['idle', 'SPEECH_DONE'],
      ['idle', 'ERROR'],
      ['listening', 'START'],
      ['listening', 'REPLY_READY'],
      ['listening', 'SPEECH_DONE'],
      ['thinking', 'START'],
      ['thinking', 'HEARD_TEXT'],
      ['thinking', 'HEARD_NOTHING'],
      ['thinking', 'SPEECH_DONE'],
      ['speaking', 'START'],
      ['speaking', 'HEARD_TEXT'],
      ['speaking', 'REPLY_READY'],
      ['speaking', 'ERROR'],
    ];
    for (const [state, event] of cases) {
      expect(voiceReducer(state, event), `${state} + ${event}`).toBe(state);
    }
  });

  it('runs a full happy-path conversation loop', () => {
    expect(run(['START', 'HEARD_TEXT', 'REPLY_READY', 'SPEECH_DONE'])).toBe('listening');
    expect(run(['START', 'HEARD_TEXT', 'REPLY_READY', 'SPEECH_DONE', 'STOP'])).toBe('idle');
  });

  it('handles a silent turn (heard nothing, then a real turn)', () => {
    expect(run(['START', 'HEARD_NOTHING', 'HEARD_TEXT', 'REPLY_EMPTY'])).toBe('listening');
  });

  it('recovers from mid-turn errors and keeps the session alive', () => {
    expect(run(['START', 'HEARD_TEXT', 'ERROR', 'HEARD_TEXT', 'REPLY_READY'])).toBe('speaking');
  });
});
