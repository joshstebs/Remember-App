'use client';

import { useEffect, useState } from 'react';
import {
  pushSupported,
  vapidConfigured,
  getPushSubscription,
  subscribePush,
  unsubscribePush,
  sendTestPush,
  getDeviceId,
} from '@/lib/push';
import { getSyncId } from '@/lib/sync';

type BellState = 'hidden' | 'off' | 'on' | 'denied' | 'noconfig';

export default function PushBell() {
  const [state, setState] = useState<BellState>('hidden');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      if (!pushSupported()) return;
      if (!vapidConfigured()) {
        setState('noconfig');
        return;
      }
      if (Notification.permission === 'denied') {
        setState('denied');
        return;
      }
      const sub = await getPushSubscription().catch(() => null);
      setState(sub ? 'on' : 'off');
    })();
  }, []);

  async function toggle() {
    if (busy || state === 'hidden' || state === 'noconfig' || state === 'denied') return;
    setBusy(true);
    try {
      const deviceId = getDeviceId();
      const syncId = getSyncId();
      if (state === 'on') {
        await unsubscribePush(syncId, deviceId);
        setState('off');
      } else {
        const p = await Notification.requestPermission();
        if (p !== 'granted') {
          setState('denied');
          return;
        }
        const ok = await subscribePush(syncId, deviceId);
        setState(ok ? 'on' : 'off');
      }
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    try {
      const ok = await sendTestPush(getSyncId(), getDeviceId());
      if (!ok) alert('Test push failed — is the push server configured?');
    } finally {
      setBusy(false);
    }
  }

  if (state === 'hidden') return null;
  if (state === 'noconfig') {
    return (
      <span className="push-bell" title="Push not configured — add VAPID keys (see README)">
        🔕
      </span>
    );
  }
  if (state === 'denied') {
    return (
      <span className="push-bell" title="Notifications are blocked for this site — enable them in your browser settings">
        🔕
      </span>
    );
  }
  return (
    <span className="push-wrap">
      <button
        className={`push-bell ${state === 'on' ? 'active' : ''}`}
        onClick={toggle}
        disabled={busy}
        title={state === 'on' ? 'Push notifications on — tap to turn off' : 'Turn on push notifications'}
        aria-label="Toggle push notifications"
      >
        {state === 'on' ? '🔔' : '🔕'}
      </button>
      {state === 'on' && (
        <button className="text-btn" onClick={test} disabled={busy}>
          Test
        </button>
      )}
    </span>
  );
}
