// Server-side Web Push sender (VAPID).

import webPush from 'web-push';

let ready = false;

export function getWebPush(): typeof webPush | null {
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return null;
  if (!ready) {
    webPush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:remember@localhost', pub, priv);
    ready = true;
  }
  return webPush;
}
