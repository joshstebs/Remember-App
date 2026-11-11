// Bounds and cleanup for the AI secretary request. Callers must already be
// allowlisted; history is still trimmed and checked before it is forwarded.

export const MAX_CHAT_MESSAGES = 48;
export const MAX_MESSAGE_CHARS = 8_000;
export const MAX_HISTORY_CHARS = 100_000;

const ROLES = new Set(['user', 'assistant', 'tool']);

export interface BoundedChatMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: unknown[];
  tool_call_id?: string;
}

export function resolveTimeZone(input: unknown): string {
  const fallback = 'America/Toronto';
  if (typeof input !== 'string') return fallback;
  const tz = input.trim().slice(0, 80);
  if (!tz) return fallback;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return tz;
  } catch {
    return fallback;
  }
}

/** Keep the newest turns, and never start the slice on an orphaned tool result. */
export function trimApiHistory<T extends { role: string }>(msgs: T[], max = MAX_CHAT_MESSAGES): T[] {
  if (msgs.length <= max) return msgs;
  let start = msgs.length - max;
  while (start < msgs.length && msgs[start].role !== 'user') start++;
  if (start >= msgs.length) return msgs.slice(-max);
  return msgs.slice(start);
}

export function sanitizeChatMessages(
  input: unknown
): { ok: true; messages: BoundedChatMessage[] } | { ok: false; error: string } {
  if (!Array.isArray(input) || input.length === 0) return { ok: false, error: 'Missing messages.' };
  if (input.length > MAX_CHAT_MESSAGES) return { ok: false, error: 'Conversation is too long.' };

  const messages: BoundedChatMessage[] = [];
  let total = 0;
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'Invalid message.' };
    const role = (raw as { role?: unknown }).role;
    if (typeof role !== 'string' || !ROLES.has(role)) return { ok: false, error: 'Invalid message role.' };
    const contentRaw = (raw as { content?: unknown }).content;
    const content = typeof contentRaw === 'string' ? contentRaw.slice(0, MAX_MESSAGE_CHARS) : '';
    total += content.length;
    if (total > MAX_HISTORY_CHARS) return { ok: false, error: 'Conversation is too long.' };

    const msg: BoundedChatMessage = { role: role as BoundedChatMessage['role'], content };
    if (role === 'tool') {
      const id = (raw as { tool_call_id?: unknown }).tool_call_id;
      if (typeof id !== 'string' || !id || id.length > 200) return { ok: false, error: 'Invalid tool result.' };
      msg.tool_call_id = id;
    }
    if (role === 'assistant' && (raw as { tool_calls?: unknown }).tool_calls !== undefined) {
      const incoming = (raw as { tool_calls?: unknown }).tool_calls;
      if (!Array.isArray(incoming)) return { ok: false, error: 'Invalid tool call.' };
      const calls = [];
      for (const call of incoming.slice(0, 8)) {
        const safe = sanitizeToolCall(call);
        if (!safe) return { ok: false, error: 'Invalid tool call.' };
        calls.push(safe);
      }
      const encoded = JSON.stringify(calls);
      if (encoded.length > 20_000) return { ok: false, error: 'Tool call is too large.' };
      total += encoded.length;
      if (total > MAX_HISTORY_CHARS) return { ok: false, error: 'Conversation is too long.' };
      if (calls.length) msg.tool_calls = calls;
    }
    messages.push(msg);
  }
  if (!messages.some((message) => message.role === 'user' && message.content.trim())) {
    return { ok: false, error: 'Missing messages.' };
  }
  return { ok: true, messages };
}

function sanitizeToolCall(
  raw: unknown
): { id: string; type: 'function'; function: { name: string; arguments: string } } | null {
  if (!raw || typeof raw !== 'object') return null;
  const call = raw as { id?: unknown; function?: { name?: unknown; arguments?: unknown } };
  const id = typeof call.id === 'string' ? call.id.slice(0, 80) : '';
  const name = typeof call.function?.name === 'string' ? call.function.name : '';
  const args = typeof call.function?.arguments === 'string' ? call.function.arguments.slice(0, 4_000) : '';
  if (!id || !/^[a-z_]{1,64}$/.test(name)) return null;
  return { id, type: 'function', function: { name, arguments: args } };
}

/** Stable client-facing code. Provider text can echo credentials, so it stays on the server. */
export function aiErrorCode(e: unknown): 'AI_AUTH' | 'AI_REQUEST_FAILED' {
  const status =
    typeof e === 'object' && e && 'status' in e && typeof (e as { status?: unknown }).status === 'number'
      ? (e as { status: number }).status
      : undefined;
  if (status === 401 || status === 403) return 'AI_AUTH';
  const msg = e instanceof Error ? e.message : '';
  if (/api key/i.test(msg)) return 'AI_AUTH';
  return 'AI_REQUEST_FAILED';
}
