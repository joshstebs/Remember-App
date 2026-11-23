// Client-side Web Push helpers.

import { validRecordId } from './ids';
import { getSyncId, enableSync, pushSync } from './sync';

let ephemeralDeviceId: string | null = null;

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

let vapidKeyRequest: Promise<string | null> | null = null;

async function getVapidPublicKey(): Promise<string | null> {
  if (!vapidKeyRequest) {
    vapidKeyRequest = fetch('/api/push/config', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return null;
        const body = (await response.json()) as { publicKey?: unknown };
        return typeof body?.publicKey === 'string' && body.publicKey ? body.publicKey : null;
      })
      .catch(() => null);
  }
  return vapidKeyRequest;
}

export async function vapidConfigured(): Promise<boolean> {
  return !!(await getVapidPublicKey());
}

export function getDeviceId(): string {
  try {
    let id = localStorage.getItem('remember.device-id.v1');
    // The old fallback was a shared key, so devices that could not persist
    // storage would register push under one record.
    if (!id || id === 'unknown-device' || !validRecordId(id)) {
      id = crypto.randomUUID();
      localStorage.setItem('remember.device-id.v1', id);
    }
    ephemeralDeviceId = null;
    return id;
  } catch {
    if (!ephemeralDeviceId) ephemeralDeviceId = crypto.randomUUID();
    return ephemeralDeviceId;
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
  const key = await getVapidPublicKey();
  if (!key) return false;
  // The server-side daily due-scan only looks at sync datasets. Make sure this
  // device's reminders live under a sync key BEFORE registering the
  // subscription there — otherwise the 9am cron can never reach this device
  // (the manual test push would still work, hiding the problem).
  const sid = syncId || enableSync();
  try {
    await pushSync();
  } catch {
    /* offline — reminders sync on the next app edit */
  }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(key),
  });
  const res = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON(), syncId: sid, deviceId }),
  });
  return res.ok;
}

/**
 * Self-heal for devices that subscribed before sync was ensured: if the
 * browser holds a push subscription but the server doesn't know this device
 * under the current sync key, adopt the registration into the sync dataset
 * (uploading local reminders first) and drop the orphan device-key record.
 * Runs silently on app mount; returns true when it migrated something.
 */
export async function healPushRegistration(): Promise<boolean> {
  try {
    const sub = await getPushSubscription();
    if (!sub) return false;
    const sid = getSyncId() || enableSync();
    const deviceId = getDeviceId();
    const devices = await listPushDevices(sid);
    if (devices.some((d) => d.deviceId === deviceId)) return false;
    try {
      await pushSync();
    } catch {
      /* offline — retry on next mount */
    }
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub.toJSON(), syncId: sid, deviceId }),
    });
    if (!res.ok) return false;
    // Remove the orphan registration stored under the device key (no syncId
    // targets the device-key record). Keeps the local browser subscription.
    try {
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, targetDeviceId: deviceId }),
      });
    } catch {
      /* orphan cleanup is best-effort */
    }
    return true;
  } catch {
    return false;
  }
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

export interface PushDeviceInfo {
  deviceId: string;
  endpointTail: string;
}

/** List the devices registered for push (never exposes full endpoints). */
export async function listPushDevices(syncId: string | null): Promise<PushDeviceInfo[]> {
  try {
    const headers: Record<string, string> = {};
    const q = new URLSearchParams();
    if (syncId) headers['X-Remember-Sync-Id'] = syncId;
    else q.set('deviceId', getDeviceId());
    const res = await fetch(`/api/push/devices?${q.toString()}`, { headers });
    const data = (await res.json()) as { ok?: boolean; devices?: PushDeviceInfo[] };
    return data?.ok && Array.isArray(data.devices) ? data.devices : [];
  } catch {
    return [];
  }
}

/** Remove another device's server-side push registration (keeps local browser subscription untouched). */
export async function removePushDevice(syncId: string | null, targetDeviceId: string): Promise<boolean> {
  try {
    const res = await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ syncId, deviceId: getDeviceId(), targetDeviceId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
