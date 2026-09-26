'use client';

import { useEffect, useState } from 'react';
import Chat from '@/components/Chat';
import Reminders from '@/components/Reminders';
import PushBell from '@/components/PushBell';
import { checkDueLocal } from '@/lib/dueCheck';
import { healPushRegistration } from '@/lib/push';

export default function Home() {
  const [tab, setTab] = useState<'chat' | 'reminders'>('chat');

  useEffect(() => {
    // Foreground due-reminder check (the server cron only runs daily on the
    // Hobby plan): on mount, when the tab becomes visible, and every 60s.
    void checkDueLocal();
    // Adopt pre-existing push registrations into the sync dataset so the
    // server-side daily scan can reach this device.
    void healPushRegistration();
    const t = setInterval(() => void checkDueLocal(), 60000);
    const onVis = () => {
      if (document.visibilityState === 'visible') void checkDueLocal();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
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
          </nav>
          <PushBell />
        </div>
      </header>
      <main className="main">{tab === 'chat' ? <Chat /> : <Reminders />}</main>
    </div>
  );
}
