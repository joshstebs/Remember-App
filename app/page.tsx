'use client';

import { useEffect, useState } from 'react';
import Chat from '@/components/Chat';
import Reminders from '@/components/Reminders';
import PushBell from '@/components/PushBell';
import { loadReminders, markNotified } from '@/lib/store';

export default function Home() {
  const [tab, setTab] = useState<'chat' | 'reminders'>('chat');

  useEffect(() => {
    const check = () => {
      const now = new Date();
      for (const r of loadReminders()) {
        if (!r.done && !r.notified && r.dueAt && new Date(r.dueAt) <= now) {
          markNotified(r.id);
          if ('Notification' in window && Notification.permission === 'granted') {
            try {
              new Notification('Remember', { body: r.title });
            } catch {
              /* noop */
            }
          }
        }
      }
    };
    check();
    const t = setInterval(check, 30000);
    return () => clearInterval(t);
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
