// AI tool definitions (OpenAI function-calling format) + client-side execution.
// Tools run in the browser against localStorage so reminders stay on-device.

import { addReminder, loadReminders, toggleReminder, deleteReminder } from './store';
import { pushSync, recordDeletion } from './sync';
import { googleCalendarUrl } from './calendar';

export const TOOL_DEFS: any[] = [
  {
    type: 'function',
    function: {
      name: 'create_reminder',
      description:
        'Create a reminder for the user. Use for anything they want to remember or be reminded about. Convert relative times to ISO 8601 using the current date/time from the system prompt.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short title of the reminder, e.g. "Call the dentist"' },
          dueAt: {
            type: 'string',
            description:
              'When it is due, as ISO 8601 with timezone offset, e.g. 2026-09-21T17:00:00-04:00. Omit when there is no specific time.',
          },
          notes: { type: 'string', description: 'Optional extra details.' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_reminders',
      description: 'List the user\'s reminders. Use before answering questions like "what do I have today?"',
      parameters: {
        type: 'object',
        properties: {
          filter: {
            type: 'string',
            enum: ['upcoming', 'today', 'all', 'done'],
            description: 'Which reminders to return. Defaults to upcoming.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'complete_reminder',
      description: 'Mark a reminder as done. Match by id from list_reminders, or by title if unambiguous.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The reminder id. If unknown, call list_reminders first.' },
          title: { type: 'string', description: 'Fallback: match by title when id is unknown.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_reminder',
      description: 'Delete a reminder entirely.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The reminder id. If unknown, call list_reminders first.' },
          title: { type: 'string', description: 'Fallback: match by title when id is unknown.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calendar_link',
      description:
        'Get a Google Calendar "add event" link for an existing reminder, so the user can put it on their calendar. Call with the reminder id from create_reminder (or list_reminders) and share the returned URL with the user.',
      parameters: {
        type: 'object',
        properties: {
          reminderId: { type: 'string', description: 'The id of the reminder.' },
        },
        required: ['reminderId'],
      },
    },
  },
];

function findByIdOrTitle(id?: string, title?: string) {
  const all = loadReminders();
  if (id) {
    const hit = all.find((r) => r.id === id);
    if (hit) return hit;
  }
  if (title) {
    const t = title.toLowerCase();
    const hits = all.filter((r) => !r.done && r.title.toLowerCase().includes(t));
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return { ambiguous: hits.map((r) => ({ id: r.id, title: r.title })) } as any;
  }
  return null;
}

function summarize(r: { id: string; title: string; dueAt: string | null; done: boolean; notes?: string }) {
  return { id: r.id, title: r.title, dueAt: r.dueAt, done: r.done, notes: r.notes || undefined };
}

export function executeTool(name: string, args: any): any {
  switch (name) {
    case 'create_reminder': {
      if (!args || typeof args.title !== 'string' || !args.title.trim()) {
        return { ok: false, error: 'title is required' };
      }
      let dueAt: string | null = null;
      if (typeof args.dueAt === 'string' && args.dueAt.trim()) {
        const d = new Date(args.dueAt);
        dueAt = isNaN(d.getTime()) ? null : d.toISOString();
      }
      const r = addReminder({ title: args.title.trim(), dueAt, notes: args.notes });
      void pushSync();
      return { ok: true, reminder: summarize(r) };
    }
    case 'list_reminders': {
      const all = loadReminders();
      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      let list = all;
      const f = args?.filter || 'upcoming';
      if (f === 'upcoming') list = all.filter((r) => !r.done);
      else if (f === 'today')
        list = all.filter((r) => !r.done && r.dueAt && new Date(r.dueAt) >= startOfToday && new Date(r.dueAt) < endOfToday);
      else if (f === 'done') list = all.filter((r) => r.done);
      list = [...list].sort((a, b) => {
        if (!a.dueAt && !b.dueAt) return 0;
        if (!a.dueAt) return 1;
        if (!b.dueAt) return -1;
        return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
      });
      return { ok: true, count: list.length, reminders: list.map(summarize) };
    }
    case 'complete_reminder': {
      const hit: any = findByIdOrTitle(args?.id, args?.title);
      if (!hit) return { ok: false, error: 'No matching reminder found.' };
      if (hit.ambiguous) return { ok: false, error: 'Multiple matches — ask which one.', matches: hit.ambiguous };
      toggleReminder(hit.id);
      void pushSync();
      return { ok: true, completed: summarize({ ...hit, done: true }) };
    }
    case 'delete_reminder': {
      const hit: any = findByIdOrTitle(args?.id, args?.title);
      if (!hit) return { ok: false, error: 'No matching reminder found.' };
      if (hit.ambiguous) return { ok: false, error: 'Multiple matches — ask which one.', matches: hit.ambiguous };
      deleteReminder(hit.id);
      recordDeletion(hit.id);
      void pushSync();
      return { ok: true, deleted: hit.title };
    }
    case 'calendar_link': {
      const r = loadReminders().find((x) => x.id === args?.reminderId);
      if (!r) return { ok: false, error: 'Reminder not found.' };
      return {
        ok: true,
        url: googleCalendarUrl(r),
        hint: 'Share this Google Calendar link with the user. The Reminders tab also has a one-tap Google Calendar button and an .ics download on every reminder.',
      };
    }
    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}
