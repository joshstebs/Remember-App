import OpenAI from 'openai';
import { AI_TIMEOUT_MS } from './aiGuard';

const PRIMARY_TIMEOUT = 12_000;
const FALLBACK_MODEL = 'openrouter/free';
const PRIMARY_MODEL = 'deepseek/deepseek-v4.1-flash-fast';

function providers() {
  const primaryKey = process.env.COMMANDCODE_API_KEY || process.env.CMD_API_KEY;
  const fallbackKey = process.env.OPENROUTER_API_KEY;
  return [
    { name: 'commandcode', key: primaryKey, baseURL: 'https://api.commandcode.ai/provider/v1', model: process.env.COMMANDCODE_MODEL || PRIMARY_MODEL },
    { name: 'openrouter', key: fallbackKey, baseURL: 'https://openrouter.ai/api/v1', model: FALLBACK_MODEL },
  ].filter(p => !!p.key);
}

export function aiProviderStatus() {
  const configured = providers();
  return { commandCode: configured.some(p => p.name === 'commandcode'), openRouter: configured.some(p => p.name === 'openrouter') };
}

export function aiProviderConfigured() {
  return providers().length > 0;
}

// One primary attempt at most; only the free router may be tried afterwards.
// Both attempts share the existing 20-second provider budget and route receipt.
export async function withAiProvider<T>(call: (client: OpenAI, model: string, timeout: number) => Promise<T>): Promise<T> {
  const configured = providers();
  const deadline = Date.now() + AI_TIMEOUT_MS;
  let failure: unknown = new Error('No AI provider configured');
  for (const p of configured) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const timeout = Math.min(remaining, p.name === 'commandcode' && configured.length > 1 ? PRIMARY_TIMEOUT : AI_TIMEOUT_MS);
    try {
      const client = new OpenAI({ apiKey: p.key!, baseURL: p.baseURL, maxRetries: 0, timeout });
      return await call(client, p.model, timeout);
    } catch (error) {
      failure = error;
      // Never log provider bodies, keys, prompts or personal reminder contents.
      console.warn('AI provider attempt failed', p.name);
    }
  }
  throw failure;
}
