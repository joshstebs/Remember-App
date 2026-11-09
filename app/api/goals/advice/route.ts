// POST /api/goals/advice — generate practical strategies for a goal.
// The API key stays server-side; the client caches the result per goal.
import OpenAI from 'openai';
import { aiErrorCode } from '@/lib/chatRequest';

export const dynamic = 'force-dynamic';

const MAX_TITLE = 120;
const MAX_DESC = 1000;

export async function POST(req: Request) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return Response.json({ error: 'NO_API_KEY' }, { status: 503 });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const g = body?.goal;
  if (!g || typeof g.title !== 'string' || !g.title.trim()) {
    return Response.json({ error: 'Missing goal.' }, { status: 400 });
  }
  const title = g.title.trim().slice(0, MAX_TITLE);
  const description = typeof g.description === 'string' ? g.description.trim().slice(0, MAX_DESC) : '';
  const targetDate = typeof g.targetDate === 'string' ? g.targetDate.slice(0, 10) : '';
  const cadence = ['weekly', 'biweekly', 'monthly'].includes(g.cadence) ? g.cadence : 'weekly';
  const recentCheckins = Array.isArray(g.checkins)
    ? g.checkins
        .slice(-5)
        .map((c: any) => `${String(c?.at || '').slice(0, 10)}${c?.note ? ': ' + String(c.note).slice(0, 200) : ''}`)
        .join('\n')
    : '';

  const prompt = `The user is working on this personal goal:
Title: ${title}
${description ? `Details: ${description}\n` : ''}${targetDate ? `Target date: ${targetDate}\n` : ''}Check-in cadence: ${cadence}
${recentCheckins ? `Recent check-ins:\n${recentCheckins}\n` : 'No check-ins logged yet.\n'}
Give 3 to 5 practical, specific strategies to help them make progress. Rules:
- Plain language, warm and encouraging, no fluff. The reply is spoken aloud in voice mode, so keep each strategy to 1-2 short sentences.
- Concrete and actionable, not generic ("break it into a weekly habit" beats "stay motivated").
- If recent check-ins show a struggle, address it gently and suggest a smaller next step.
- Do NOT give regulated financial, medical, or legal advice (no "invest in X", no diagnoses, no debt-settlement tactics). General budgeting habits and organization tips are fine.
Respond ONLY with valid JSON: {"strategies": ["...", "..."]}`;

  try {
    const client = new OpenAI({ apiKey });
    const completion = await client.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-5.6-luna',
      messages: [{ role: 'user', content: prompt }],
      response_format: { type: 'json_object' },
      reasoning_effort: 'none',
    });
    const raw = completion.choices[0]?.message?.content || '{}';
    let parsed: any = {};
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
    const strategies = Array.isArray(parsed.strategies)
      ? parsed.strategies.filter((s: any) => typeof s === 'string' && s.trim()).slice(0, 5)
      : [];
    if (!strategies.length) return Response.json({ error: 'AI returned no strategies.' }, { status: 502 });
    return Response.json({ strategies, generatedAt: new Date().toISOString() });
  } catch (e: unknown) {
    const code = aiErrorCode(e);
    console.error('goal advice failed', code);
    return Response.json({ error: code }, { status: 502 });
  }
}
