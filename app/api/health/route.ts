import { aiProviderStatus } from '@/lib/aiProvider';
// Public deployment health check. Reports which backing services are wired
// up WITHOUT exposing any secret values. Useful after a deploy to confirm
// KV and push are actually configured.

import { aiAllowlistConfigured } from '@/lib/aiGuard';
import { storageKind } from '@/lib/kv';

export const dynamic = 'force-dynamic';

export async function GET() {
  const kv = storageKind();
  const storage = kv === 'kv' ? 'kv' : process.env.NODE_ENV === 'production' ? 'missing' : 'memory';
  const push =
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY ? 'configured' : 'missing';
  return Response.json({
    storage,
    push,
    cronSecret: !!process.env.CRON_SECRET,
    // 'secret' = check-due requires the bearer token; 'degraded' = check-due
    // allows the scheduled cron through, throttled to one scan per 15 min.
    cronMode: process.env.CRON_SECRET ? 'secret' : 'degraded',
    // True when at least one sync ID may call the paid AI routes. The IDs stay server-side.
    aiAllowlist: aiAllowlistConfigured(),
    aiProviders: aiProviderStatus(),
    env: process.env.NODE_ENV || 'unknown',
  });
}
