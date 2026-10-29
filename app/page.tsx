'use client';

import { useEffect, useState } from 'react';
import Chat from '@/components/Chat';
import Reminders from '@/components/Reminders';
import Goals from '@/components/Goals';
import PushBell from '@/components/PushBell';
import { checkDueLocal } from '@/lib/dueCheck';
import { healPushRegistration } from '@/lib/push';
import { getSyncId, pushSync, pullSync } from '@/lib/sync';

type Tab = 'chat' | 'reminders' | 'goals';

export default function Home() {
  const [tab, setTab] = useState<Tab>('chat');

  useEffect(() => {
    // Deep-link from a goal check-in push notification.
    try {
      const t = new URLSearchParams(window.location.search).get('tab');
      if (t === 'goals' || t === 'reminders' || t === 'chat') setTab(t);
    } catch {
      /* noop */
    }
    // Foreground due-reminder check (the server cron only runs daily on the
    // Hobby plan): on mount, when the tab becomes visible, and every 60s.
    let stopped = false;
    let checking = false;
    const refresh = async () => {
      if (stopped || checking) return;
      checking = true;
      try {
        // Upload offline edits before pulling, then publish any alert advances.
        if (getSyncId()) {
          await pushSync();
          if (stopped) return;
          await pullSync();
        }
        if (stopped) return;
        await checkDueLocal();
        if (!stopped && getSyncId()) await pushSync();
      } finally {
        checking = false;
      }
    };
    void refresh();
    // Adopt pre-existing push registrations into the sync dataset so the
    // server-side daily scan can reach this device.
    void healPushRegistration();
    const t = setInterval(() => void refresh(), 60000);
    const onVis = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stopped = true;
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="brand-dot" aria-hidden />
          <h1>Remember</h1>
        </div>
        <div className="top-right">
          <nav className="tabs" aria-label="Sections">
            <button className={tab === 'chat' ? 'active' : ''} onClick={() => setTab('chat')}>
              Chat
            </button>
            <button className={tab === 'reminders' ? 'active' : ''} onClick={() => setTab('reminders')}>
              Reminders
            </button>
            <button className={tab === 'goals' ? 'active' : ''} onClick={() => setTab('goals')}>
              Goals
            </button>
          </nav>
          <PushBell />
        </div>
      </header>
      <main className="main">{tab === 'chat' ? <Chat /> : tab === 'reminders' ? <Reminders /> : <Goals />}</main>
    </div>
  );
}
