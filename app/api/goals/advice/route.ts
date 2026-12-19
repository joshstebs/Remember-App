import { aiProviderConfigured, withAiProvider } from '@/lib/aiProvider';
// POST /api/goals/advice — generate practical strategies for a goal.
// The API key stays server-side; the client caches the result per goal.
import { aiErrorCode } from '@/lib/chatRequest';
import {
  AI_MAX_OUTPUT_TOKENS,
  aiJson,
  claimAiCall,
  clientIp,
  readIdempotencyKey,
  readJsonBody,
  requireAiUser,
} from '@/lib/aiGuard';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const MAX_TITLE = 120;
const MAX_DESC = 1000;

export async function POST(req: Request) {
  const user = requireAiUser(req);
  if (!user.ok) return user.response;

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body as { goal?: { title?: unknown; description?: unknown; targetDate?: unknown; cadence?: unknown; checkins?: unknown } };
  const goal = body?.goal;
  if (!goal || typeof goal.title !== 'string' || !goal.title.trim()) {
    return aiJson({ error: 'Missing goal.' }, 400);
  }
  const idempotencyKey = readIdempotencyKey(req);
  if (idempotencyKey instanceof Response) return idempotencyKey;

  if (!aiProviderConfigured()) return aiJson({ error: 'NO_API_KEY' }, 503);

  const title = goal.title.trim().slice(0, MAX_TITLE);
  const description = typeof goal.description === 'string' ? goal.description.trim().slice(0, MAX_DESC) : '';
  const targetDate = typeof goal.targetDate === 'string' ? goal.targetDate.slice(0, 10) : '';
  const cadence = goal.cadence === 'weekly' || goal.cadence === 'biweekly' || goal.cadence === 'monthly' ? goal.cadence : 'weekly';
  const recentCheckins = Array.isArray(goal.checkins)
    ? goal.checkins
        .slice(-5)
        .map((checkin) => {
          const entry = checkin as { at?: unknown; note?: unknown };
          const at = String(entry?.at || '').slice(0, 10);
          const note = entry?.note ? ': ' + String(entry.note).slice(0, 200) : '';
          return `${at}${note}`;
        })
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

  const claim = await claimAiCall(user.syncId, idempotencyKey, clientIp(req), 'advice');
  if (claim instanceof Response) return claim;

  try {
    const completion = await withAiProvider(async (client, model, timeout) => {
      const result = await client.chat.completions.create(
      {
        model,
        messages: [{ role: 'user', content: prompt }],
        response_format: { type: 'json_object' },
        max_tokens: AI_MAX_OUTPUT_TOKENS,
      },
      { timeout, maxRetries: 0 }
      );
      const message = result.choices[0]?.message;
      if (!message) throw new Error('Empty AI response');
      const parsed = JSON.parse(message.content || '{}');
      if (!Array.isArray(parsed.strategies) || !parsed.strategies.some((s: unknown) => typeof s === 'string' && s.trim())) throw new Error('Invalid AI strategies');
      return result;
    });
    const raw = completion.choices[0]?.message?.content || '{}';
    let parsedReply: { strategies?: unknown } = {};
    try {
      parsedReply = JSON.parse(raw);
    } catch {
      parsedReply = {};
    }
    const strategies = Array.isArray(parsedReply.strategies)
      ? parsedReply.strategies.filter((item): item is string => typeof item === 'string' && !!item.trim()).slice(0, 5)
      : [];
    if (!strategies.length) {
      const payload = { error: 'AI returned no strategies.' };
      try {
        await claim.settle(502, payload);
      } catch {
        console.error('ai receipt failed');
      }
      return aiJson(payload, 502);
    }
    const payload = { strategies, generatedAt: new Date().toISOString() };
    try {
      await claim.settle(200, payload);
    } catch {
      console.error('ai receipt failed');
    }
    return aiJson(payload);
  } catch (error: unknown) {
    const code = aiErrorCode(error);
    console.error('goal advice failed', code);
    const payload = { error: code };
    try {
      await claim.settle(502, payload);
    } catch {
      console.error('ai receipt failed');
    }
    return aiJson(payload, 502);
  } finally {
    await claim.release();
  }
}
