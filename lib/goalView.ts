/** Calendar-day label for a goal date. Near midnight, "tomorrow" means the next calendar day. */
export function formatGoalDate(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  const start = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  const diffDays = Math.round((start(d) - start(now)) / 86400000);
  const date = d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  if (diffDays < 0) return `${date} (overdue)`;
  if (diffDays <= 7) return `${date} (in ${diffDays}d)`;
  return date;
}

export function filterByText<T extends { title: string; description?: string }>(items: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter((item) => `${item.title} ${item.description || ''}`.toLowerCase().includes(q));
}
