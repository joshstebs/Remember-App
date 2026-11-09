// Client-side agentic chat loop: talks to /api/chat, executes tool calls
// locally (reminders live in localStorage), and repeats until the
// assistant gives a final text answer.

import { trimApiHistory } from './chatRequest';
import { executeTool } from './tools';

export interface ApiMsg {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: any[];
  tool_call_id?: string;
}

export interface DisplayMsg {
  role: 'user' | 'assistant';
  text: string;
}

const MAX_TOOL_ROUNDS = 6;

export async function agentReply(history: ApiMsg[], userText: string): Promise<{ reply: string; history: ApiMsg[] }> {
  const msgs: ApiMsg[] = [...history, { role: 'user', content: userText }];

  for (let i = 0; i < MAX_TOOL_ROUNDS; i++) {
    const timeZone =
      typeof window !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'America/Toronto';
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: trimApiHistory(msgs), timeZone }),
    });
    if (!res.ok) {
      let err: any = {};
      try {
        err = await res.json();
      } catch {
        /* noop */
      }
      throw new Error(err.error || `Request failed (${res.status})`);
    }
    const data = await res.json();
    const m = data.message || {};
    const assistantMsg: ApiMsg = {
      role: 'assistant',
      content: m.content || '',
      tool_calls: m.tool_calls && m.tool_calls.length ? m.tool_calls : undefined,
    };
    msgs.push(assistantMsg);

    if (!assistantMsg.tool_calls || assistantMsg.tool_calls.length === 0) {
      return { reply: assistantMsg.content, history: msgs };
    }

    for (const tc of assistantMsg.tool_calls) {
      let result: any;
      try {
        const args = JSON.parse(tc.function?.arguments || '{}');
        result = executeTool(tc.function?.name, args);
      } catch (e: any) {
        result = { ok: false, error: String((e && e.message) || e) };
      }
      msgs.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
    }
  }

  const last = [...msgs].reverse().find((m) => m.role === 'assistant' && m.content);
  return { reply: (last && last.content) || 'Done — anything else?', history: msgs };
}

const CHAT_KEY = 'remember.chat.v1';
const CHAT_CAP = 60;

export function loadChat(): DisplayMsg[] {
  try {
    const raw = localStorage.getItem(CHAT_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string') : [];
  } catch {
    return [];
  }
}

export function persistChat(msgs: DisplayMsg[]): DisplayMsg[] {
  const capped = msgs.slice(-CHAT_CAP);
  try {
    localStorage.setItem(CHAT_KEY, JSON.stringify(capped));
  } catch {
    /* noop */
  }
  return capped;
}
