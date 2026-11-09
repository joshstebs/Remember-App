export type AppTab = 'chat' | 'reminders' | 'goals';

const TABS: readonly AppTab[] = ['chat', 'reminders', 'goals'];

export function tabFromSearch(search: string): AppTab | null {
  try {
    const raw = search.startsWith('?') ? search.slice(1) : search;
    const tab = new URLSearchParams(raw).get('tab');
    return TABS.includes(tab as AppTab) ? (tab as AppTab) : null;
  } catch {
    return null;
  }
}

export function tabFromAppUrl(url: string): AppTab | null {
  try {
    return tabFromSearch(new URL(url, 'https://remember.local').search);
  } catch {
    return null;
  }
}
