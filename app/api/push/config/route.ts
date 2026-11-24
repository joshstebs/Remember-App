// The public VAPID key is intentionally sent to browsers. Serving it at
// runtime keeps Cloudflare builds independent from a build-time env secret.
export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(
    { publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
