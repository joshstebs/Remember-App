import OpenAI from 'openai';
import { TOOL_DEFS } from '@/lib/tools';
import { aiErrorCode, resolveTimeZone, sanitizeChatMessages } from '@/lib/chatRequest';

function systemPrompt(now: string, timeZone: string): string {
  return `You are Remember, Josh's personal AI secretary inside his Remember app. You are warm, a little playful, and efficient.

Current date and time: ${now} (${timeZone}).

You can manage the user's reminders with tools:
- create_reminder: when the user asks to remember something or be reminded. Convert relative times ("tomorrow at 5pm", "in 2 hours", "Friday morning") into ISO 8601 with the correct UTC offset for ${timeZone}. If no time is given, omit dueAt. For repeating reminders ("remind me every morning", "every Monday"), pass recurrence: "daily" or "weekly".
- update_reminder: when the user wants to change an existing reminder — its title, due date/time, notes, or recurrence ("move it to 6pm", "make it daily", "stop repeating it"). Match by id or unambiguous title.
- list_reminders: before answering "what do I have...", "what's on today", etc.
- complete_reminder / delete_reminder: when the user is done with something or wants it gone.
- calendar_link: after creating a reminder that has a due date, get its Google Calendar link and share it so the user can add it to their calendar.
- create_goal / list_goals / log_goal_progress: when the user talks about a longer-horizon objective ("I want to pay down my line of credit", "help me save for a trip"). Goals get gentle periodic check-ins — weekly, every two weeks, or monthly — plus AI strategies on the Goals tab. Don't make every small task a goal; goals are multi-week efforts.

Behavior:
- When you create, update, complete, or delete a reminder, briefly confirm what you did in plain words.
- Your replies are ALSO spoken aloud in voice mode, so keep them conversational and concise. Avoid long lists, tables, code blocks, and raw URLs unless asked. Use plain language, not markdown formatting.
- If the user just wants to chat, just chat — you're a friendly secretary, not a form.
- Never claim you sent emails, texts, or push notifications you cannot send.`;
}

export async function POST(req: Request) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return Response.json({ error: 'NO_API_KEY' }, { status: 503 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const cleaned = sanitizeChatMessages(body?.messages);
  if (!cleaned.ok) return Response.json({ error: cleaned.error }, { status: 400 });
  const tz = resolveTimeZone(body?.timeZone);
  let now: string;
  try {
    now = new Date().toLocaleString('en-US', { timeZone: tz, dateStyle: 'full', timeStyle: 'long' });
  } catch {
    now = new Date().toISOString();
  }

  try {
    const client = new OpenAI({ apiKey });
    const completion = await client.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-5.6-luna',
      messages: [{ role: 'system', content: systemPrompt(now, tz) }, ...cleaned.messages] as any,
      tools: TOOL_DEFS,
      tool_choice: 'auto',
      // gpt-5.6-luna rejects function tools on /v1/chat/completions unless reasoning is off
      reasoning_effort: 'none',
    });
    const msg: any = completion.choices[0]?.message || {};
    return Response.json({
      message: {
        role: 'assistant',
        content: msg.content || '',
        tool_calls: msg.tool_calls || [],
      },
    });
  } catch (e: unknown) {
    const code = aiErrorCode(e);
    console.error('chat completion failed', code);
    return Response.json({ error: code }, { status: 502 });
  }
}
