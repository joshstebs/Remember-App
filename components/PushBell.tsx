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
  listPushDevices,
  removePushDevice,
  type PushDeviceInfo,
} from '@/lib/push';
import { getSyncId } from '@/lib/sync';

type BellState = 'hidden' | 'off' | 'on' | 'denied' | 'noconfig';

export default function PushBell() {
  const [state, setState] = useState<BellState>('hidden');
  const [busy, setBusy] = useState(false);
  const [devices, setDevices] = useState<PushDeviceInfo[] | null>(null);
  const [showDevices, setShowDevices] = useState(false);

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

  async function refreshDevices() {
    setDevices(await listPushDevices(getSyncId()));
  }

  async function toggleDevices() {
    if (showDevices) {
      setShowDevices(false);
      return;
    }
    setDevices(await listPushDevices(getSyncId()));
    setShowDevices(true);
  }

  async function removeDevice(target: PushDeviceInfo) {
    const mine = target.deviceId === getDeviceId();
    if (mine) {
      // Removing this device: use the normal off-switch so the browser
      // subscription is cleaned up too.
      await toggle();
      setShowDevices(false);
      return;
    }
    setBusy(true);
    try {
      await removePushDevice(getSyncId(), target.deviceId);
      await refreshDevices();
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
      {state === 'on' && (
        <button className="text-btn" onClick={toggleDevices} disabled={busy}>
          Devices
        </button>
      )}
      {state === 'on' && showDevices && (
        <div className="devices" role="dialog" aria-label="Push devices">
          <div className="devices-title">Push devices</div>
          {!devices ? (
            <div className="device-row">Loading…</div>
          ) : devices.length === 0 ? (
            <div className="device-row">No devices registered.</div>
          ) : (
            devices.map((d) => (
              <div className="device-row" key={d.deviceId}>
                <span className="device-id">
                  …{d.endpointTail}
                  {d.deviceId === getDeviceId() && <span className="this"> (this device)</span>}
                </span>
                <button className="device-remove" onClick={() => removeDevice(d)} disabled={busy}>
                  Remove
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </span>
  );
}
