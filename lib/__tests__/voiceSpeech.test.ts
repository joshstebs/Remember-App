import { describe, expect, it } from 'vitest';
import { speechText } from '../voice';
import { TOOL_DEFS } from '../tools';

describe('reminder readback', () => {
  it('does not offer the agent a calendar link tool', () => {
    expect(TOOL_DEFS.map((tool) => tool.function.name)).not.toContain('calendar_link');
  });

  it('keeps the saved reminder and drops calendar boilerplate', () => {
    expect(
      speechText(
        'Saved: call the dentist on Friday at 5 pm. Add it to your Google Calendar here: https://calendar.google.com/calendar/render?action=TEMPLATE. The Reminders tab also has an .ics download.'
      )
    ).toBe('Saved: call the dentist on Friday at 5 pm.');
  });

  it('drops markdown calendar links and bare URLs', () => {
    expect(speechText('Saved: take out the trash tomorrow at 7 am. [Google Calendar](https://example.com/cal) https://example.com/other')).toBe(
      'Saved: take out the trash tomorrow at 7 am.'
    );
  });

  it('keeps an ordinary reminder that mentions a calendar', () => {
    expect(speechText('Saved: buy a wall calendar on Saturday.')).toBe('Saved: buy a wall calendar on Saturday.');
  });
});
