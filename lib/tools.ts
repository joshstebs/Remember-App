// AI tool definitions (OpenAI function-calling format) + client-side execution.
// Tools run in the browser against localStorage so reminders stay on-device.

import { addReminder, completeReminder, loadReminders, deleteReminder, updateReminder } from './store';
import {
  addGoal,
  loadGoals,
  logCheckin,
  CADENCE_LABEL,
  type GoalCadence,
} from './goals';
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
          recurrence: {
            type: 'string',
            enum: ['daily', 'weekly'],
            description:
              'Repeat the reminder on this cadence, e.g. "remind me every morning" → recurrence daily with a morning dueAt.',
          },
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
      name: 'update_reminder',
      description:
        'Edit an existing reminder — change its title, due date/time, notes, or recurrence (daily/weekly). Match by id from list_reminders, or by title if unambiguous. Pass recurrence as "daily", "weekly", or null to make it one-off.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The reminder id. If unknown, call list_reminders first.' },
          title: { type: 'string', description: 'Fallback: match by (current) title when id is unknown.' },
          newTitle: { type: 'string', description: 'New title for the reminder.' },
          dueAt: {
            type: 'string',
            description:
              'New due date/time as ISO 8601 with timezone offset. Pass an empty string to clear the due date.',
          },
          notes: { type: 'string', description: 'New notes (replaces existing notes).' },
          recurrence: {
            type: ['string', 'null'],
            enum: ['daily', 'weekly', null],
            description: 'New recurrence, or null to stop repeating.',
          },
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
  {
    type: 'function',
    function: {
      name: 'create_goal',
      description:
        'Create a goal — a longer-horizon objective the user wants to work toward, like "pay down my line of credit" or "run a 10k". Goals get gentle periodic check-ins (weekly, every two weeks, or monthly), not daily alarms. Use when the user says they want to work toward something over time.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short goal title, e.g. "Pay down my line of credit"' },
          description: { type: 'string', description: 'Optional details or why it matters.' },
          targetDate: {
            type: 'string',
            description: 'Optional target date as ISO 8601 with timezone offset.',
          },
          cadence: {
            type: 'string',
            enum: ['weekly', 'biweekly', 'monthly'],
            description: 'How often to check in on the goal. Defaults to weekly.',
          },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_goals',
      description: 'List the user\'s goals and their upcoming check-ins.',
      parameters: {
        type: 'object',
        properties: {
          includeArchived: { type: 'boolean', description: 'Include archived goals. Defaults to false.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'log_goal_progress',
      description: 'Log a progress check-in on a goal (records a note and schedules the next check-in).',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The goal id. If unknown, call list_goals first.' },
          title: { type: 'string', description: 'Fallback: match by title when id is unknown.' },
          note: { type: 'string', description: 'Optional note about the progress made.' },
        },
      },
    },
  },
];

function findByIdOrTitle(id?: string, title?: string, opts?: { includeDone?: boolean }) {
  const all = loadReminders();
  if (id) {
    const hit = all.find((r) => r.id === id);
    if (hit) return hit;
  }
  if (title) {
    const t = title.toLowerCase();
    const hits = all.filter((r) => (opts?.includeDone || !r.done) && r.title.toLowerCase().includes(t));
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return { ambiguous: hits.map((r) => ({ id: r.id, title: r.title })) } as any;
  }
  return null;
}

function summarize(r: { id: string; title: string; dueAt: string | null; done: boolean; notes?: string; recurrence?: 'daily' | 'weekly' | null }) {
  return {
    id: r.id,
    title: r.title,
    dueAt: r.dueAt,
    done: r.done,
    notes: r.notes || undefined,
    recurrence: r.recurrence || undefined,
  };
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
      const r = addReminder({
        title: args.title.trim(),
        dueAt,
        notes: args.notes,
        recurrence: args.recurrence === 'daily' || args.recurrence === 'weekly' ? args.recurrence : null,
      });
      void pushSync();
      return { ok: true, reminder: summarize(r) };
    }
    case 'update_reminder': {
      const hit: any = findByIdOrTitle(args?.id, args?.title);
      if (!hit) return { ok: false, error: 'No matching reminder found.' };
      if (hit.ambiguous) return { ok: false, error: 'Multiple matches — ask which one.', matches: hit.ambiguous };
      const patch: { title?: string; dueAt?: string | null; notes?: string; recurrence?: 'daily' | 'weekly' | null } = {};
      if (typeof args?.newTitle === 'string' && args.newTitle.trim()) patch.title = args.newTitle.trim();
      if (typeof args?.dueAt === 'string') {
        if (!args.dueAt.trim()) {
          patch.dueAt = null;
        } else {
          const d = new Date(args.dueAt);
          if (isNaN(d.getTime())) return { ok: false, error: 'Could not parse dueAt — use ISO 8601.' };
          patch.dueAt = d.toISOString();
        }
      }
      if (typeof args?.notes === 'string') patch.notes = args.notes;
      if (args?.recurrence === 'daily' || args?.recurrence === 'weekly' || args?.recurrence === null)
        patch.recurrence = args.recurrence;
      if (Object.keys(patch).length === 0)
        return { ok: false, error: 'Nothing to update — pass newTitle, dueAt, notes, or recurrence.' };
      const all = updateReminder(hit.id, patch);
      const updated = all.find((r) => r.id === hit.id);
      void pushSync();
      return { ok: true, reminder: updated ? summarize(updated) : undefined };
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
      if (hit.done) return { ok: true, alreadyDone: true, completed: summarize(hit) };
      completeReminder(hit.id);
      const updated = loadReminders().find((r) => r.id === hit.id);
      void pushSync();
      return { ok: true, completed: updated ? summarize(updated) : summarize({ ...hit, done: true }) };
    }
    case 'delete_reminder': {
      const hit: any = findByIdOrTitle(args?.id, args?.title, { includeDone: true });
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
    case 'create_goal': {
      if (!args || typeof args.title !== 'string' || !args.title.trim()) {
        return { ok: false, error: 'title is required' };
      }
      const cadence: GoalCadence =
        args.cadence === 'weekly' || args.cadence === 'biweekly' || args.cadence === 'monthly' ? args.cadence : 'weekly';
      let targetDate: string | null = null;
      if (typeof args.targetDate === 'string' && args.targetDate.trim()) {
        const d = new Date(args.targetDate);
        targetDate = isNaN(d.getTime()) ? null : d.toISOString();
      }
      const g = addGoal({ title: args.title.trim(), description: args.description, targetDate, cadence });
      void pushSync();
      return {
        ok: true,
        goal: { id: g.id, title: g.title, cadence: CADENCE_LABEL[g.cadence], nextCheckinAt: g.nextCheckinAt },
      };
    }
    case 'list_goals': {
      const all = loadGoals().filter((g) => (args?.includeArchived ? true : !g.archived));
      return {
        ok: true,
        count: all.length,
        goals: all.map((g) => ({
          id: g.id,
          title: g.title,
          description: g.description || undefined,
          cadence: CADENCE_LABEL[g.cadence],
          nextCheckinAt: g.nextCheckinAt,
          archived: g.archived,
          checkinCount: g.checkins.length,
        })),
      };
    }
    case 'log_goal_progress': {
      const all = loadGoals();
      let hit = args?.id ? all.find((g) => g.id === args.id) : null;
      if (!hit && args?.title) {
        const t = args.title.toLowerCase();
        const hits = all.filter((g) => !g.archived && g.title.toLowerCase().includes(t));
        if (hits.length === 1) hit = hits[0];
        else if (hits.length > 1)
          return { ok: false, error: 'Multiple matches — ask which one.', matches: hits.map((g) => ({ id: g.id, title: g.title })) };
      }
      if (!hit) return { ok: false, error: 'No matching goal found.' };
      logCheckin(hit.id, typeof args?.note === 'string' ? args.note : undefined);
      void pushSync();
      return { ok: true, logged: hit.title };
    }
    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}
