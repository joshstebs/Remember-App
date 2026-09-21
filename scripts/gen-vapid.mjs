// Generate a VAPID key pair for Web Push. Run: node scripts/gen-vapid.mjs
// Put the public key in NEXT_PUBLIC_VAPID_PUBLIC_KEY and the private key in
// VAPID_PRIVATE_KEY (Vercel env vars). Never commit the private key.
import webPush from 'web-push';

const keys = webPush.generateVAPIDKeys();
console.log(`NEXT_PUBLIC_VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log('VAPID_SUBJECT=mailto:you@example.com');
