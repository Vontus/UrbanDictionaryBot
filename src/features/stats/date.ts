export function formatDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(date: Date, days: number): Date {
  // Through the calendar, since days are 23 or 25 hours long on clock changes.
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function yesterday(): Date {
  return addDays(new Date(), -1);
}

export function parseDate(str: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return null;
  const d = new Date(str + "T00:00:00");
  if (isNaN(d.getTime())) return null;
  if (formatDate(d) !== str) return null;
  return d;
}

export function isSameDay(a: Date, b: Date): boolean {
  return formatDate(a) === formatDate(b);
}
