import { aiProviderConfigured, withAiProvider } from '@/lib/aiProvider';
import { TOOL_DEFS } from '@/lib/tools';
import { aiErrorCode, resolveTimeZone, sanitizeChatMessages } from '@/lib/chatRequest';
import {
  AI_MAX_OUTPUT_TOKENS,
  aiJson,
  claimAiCall,
  clientIp,
  readIdempotencyKey,
  readJsonBody,
  requireAiUser,
  type AiCall,
} from '@/lib/aiGuard';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

function systemPrompt(now: string, timeZone: string): string {
  return `You are Remember, Josh's personal AI secretary inside his Remember app. You are warm, a little playful, and efficient.

Current date and time: ${now} (${timeZone}).

You can manage the user's reminders with tools:
- create_reminder: when the user asks to remember something or be reminded. Convert relative times ("tomorrow at 5pm", "in 2 hours", "Friday morning") into ISO 8601 with the correct UTC offset for ${timeZone}. If no time is given, omit dueAt. For repeating reminders ("remind me every morning", "every Monday"), pass recurrence: "daily" or "weekly".
- update_reminder: when the user wants to change an existing reminder — its title, due date/time, notes, or recurrence ("move it to 6pm", "make it daily", "stop repeating it"). Match by id or unambiguous title.
- list_reminders: before answering "what do I have...", "what's on today", etc.
- complete_reminder / delete_reminder: when the user is done with something or wants it gone.
- create_goal / list_goals / log_goal_progress: when the user talks about a longer-horizon objective ("I want to pay down my line of credit", "help me save for a trip"). Goals get gentle periodic check-ins — weekly, every two weeks, or monthly — plus AI strategies on the Goals tab. Don't make every small task a goal; goals are multi-week efforts.

Behavior:
- When you create a reminder, reply only by reading back the reminder you saved: its title, plus its date and time and recurrence when they were saved. Do not mention calendars, calendar links or buttons, downloads, or URLs.
- When you update, complete, or delete a reminder, briefly confirm what you did in plain words, without calendar information or URLs.
- Your replies are ALSO spoken aloud in voice mode, so keep them conversational and concise. Avoid long lists, tables, code blocks, and raw URLs unless asked. Use plain language, not markdown formatting.
- If the user just wants to chat, just chat — you're a friendly secretary, not a form.
- Never claim you sent emails, texts, or push notifications you cannot send.`;
}

export async function POST(req: Request) {
  const user = requireAiUser(req);
  if (!user.ok) return user.response;

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body as { messages?: unknown; timeZone?: unknown };

  const cleaned = sanitizeChatMessages(body?.messages);
  if (!cleaned.ok) return aiJson({ error: cleaned.error }, 400);
  const idempotencyKey = readIdempotencyKey(req);
  if (idempotencyKey instanceof Response) return idempotencyKey;

  if (!aiProviderConfigured()) return aiJson({ error: 'NO_API_KEY' }, 503);

  const claim = await claimAiCall(user.syncId, idempotencyKey, clientIp(req), 'chat');
  if (claim instanceof Response) return claim;

  const tz = resolveTimeZone(body?.timeZone);
  let now: string;
  try {
    now = new Date().toLocaleString('en-US', { timeZone: tz, dateStyle: 'full', timeStyle: 'long' });
  } catch {
    now = new Date().toISOString();
  }

  try {
    const completion = await withAiProvider(async (client, model, timeout) => {
      const result = await client.chat.completions.create(
      {
        model,
        messages: [{ role: 'system', content: systemPrompt(now, tz) }, ...cleaned.messages] as never,
        tools: TOOL_DEFS,
        tool_choice: 'auto',
        max_tokens: AI_MAX_OUTPUT_TOKENS,
      },
      { timeout, maxRetries: 0 }
      );
      const message = result.choices[0]?.message;
      if (!message) throw new Error('Empty AI response');
      if (!message.content?.trim() && !message.tool_calls?.length) throw new Error('Empty AI response');
      return result;
    });
    const msg = completion.choices[0]?.message;
    const payload = {
      message: {
        role: 'assistant' as const,
        content: msg?.content || '',
        tool_calls: msg?.tool_calls || [],
      },
    };
    try {
      await claim.settle(200, payload);
    } catch {
      console.error('ai receipt failed');
    }
    return aiJson(payload);
  } catch (error: unknown) {
    const code = aiErrorCode(error);
    console.error('chat completion failed', code);
    const payload = { error: code };
    await settleFailure(claim, payload);
    return aiJson(payload, 502);
  } finally {
    await claim.release();
  }
}

async function settleFailure(claim: AiCall, payload: { error: string }): Promise<void> {
  try {
    await claim.settle(502, payload);
  } catch {
    console.error('ai receipt failed');
  }
}
