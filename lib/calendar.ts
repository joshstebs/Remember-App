// Google Calendar + .ics helpers for reminders.

import type { Reminder } from './store';

type CalInput = Pick<Reminder, 'title' | 'dueAt'>;

function toCalStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}` +
    `T${p(d.getUTCHours())}${p(d.getUTCMinutes())}00Z`
  );
}

/** Google Calendar "add event" template link (no OAuth needed). */
export function googleCalendarUrl(r: CalInput): string {
  const params = new URLSearchParams({ action: 'TEMPLATE', text: r.title });
  if (r.dueAt) {
    const start = new Date(r.dueAt);
    if (!isNaN(start.getTime())) {
      const end = new Date(start.getTime() + 60 * 60 * 1000); // default 1h
      params.set('dates', `${toCalStamp(start)}/${toCalStamp(end)}`);
    }
  }
  params.set('details', 'Created with Remember — AI Secretary');
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function icsEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

/** Download an .ics file for the reminder (works with Apple/Outlook calendars). */
export function downloadIcs(r: Pick<Reminder, 'id' | 'title' | 'dueAt'>): void {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Remember//AI Secretary//EN',
    'BEGIN:VEVENT',
    `UID:${r.id}@remember-app`,
    `DTSTAMP:${toCalStamp(new Date())}`,
  ];
  if (r.dueAt) {
    const start = new Date(r.dueAt);
    if (!isNaN(start.getTime())) {
      lines.push(`DTSTART:${toCalStamp(start)}`);
      lines.push(`DTEND:${toCalStamp(new Date(start.getTime() + 60 * 60 * 1000))}`);
    }
  }
  lines.push(`SUMMARY:${icsEscape(r.title)}`, 'END:VEVENT', 'END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(r.title || 'reminder').slice(0, 40).replace(/[^\w\- ]+/g, '').trim() || 'reminder'}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
