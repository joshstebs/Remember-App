// Client-side Web Push helpers.

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function vapidConfigured(): boolean {
  return !!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
}

export function getDeviceId(): string {
  try {
    let id = localStorage.getItem('remember.device-id.v1');
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem('remember.device-id.v1', id);
    }
    return id;
  } catch {
    return 'unknown-device';
  }
}

export async function getPushSubscription(): Promise<PushSubscription | null> {
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribePush(syncId: string | null, deviceId: string): Promise<boolean> {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!key) return false;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(key),
  });
  const res = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON(), syncId, deviceId }),
  });
  return res.ok;
}

export async function unsubscribePush(syncId: string | null, deviceId: string): Promise<void> {
  try {
    const sub = await getPushSubscription();
    if (sub) await sub.unsubscribe();
  } catch {
    /* noop */
  }
  try {
    await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ syncId, deviceId }),
    });
  } catch {
    /* noop */
  }
}

export async function sendTestPush(syncId: string | null, deviceId: string): Promise<boolean> {
  try {
    const res = await fetch('/api/push/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ syncId, deviceId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
