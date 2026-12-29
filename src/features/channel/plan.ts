import { addDays, formatDate } from "../stats/date";
import { listPending, listQueue, QueuedWotd } from "./queue";

export interface PlannedDay {
  date: string;
  /** Undefined if the word will be one of UD's picks. */
  entry: QueuedWotd | undefined;
}

export const plusDays = (date: string, days: number): string =>
  formatDate(addDays(new Date(`${date}T00:00:00`), days));

/**
 * The approved words day by day, from `from` until there are none left.
 * `assumed` is a word to count as approved.
 */
export function planDays(from: string, assumed?: number): PlannedDay[] {
  const approved = listQueue().filter(
    ({ status, defId }) => status === "approved" || defId === assumed,
  );
  const undated = approved.filter(({ date }) => date == null);
  const dated = new Map(
    approved.flatMap((entry) =>
      entry.date != null && entry.date >= from ? [[entry.date, entry]] : [],
    ),
  );
  const days: PlannedDay[] = [];
  while (undated.length + dated.size > 0) {
    const date = plusDays(from, days.length);
    days.push({ date, entry: dated.get(date) ?? undated.shift() });
    dated.delete(date);
  }
  return days;
}

/**
 * The word to review next: one for the first day from `from` without a word.
 * Days with nothing to review are left to UD.
 */
export function nextToReview(from: string): QueuedWotd | undefined {
  const pending = listPending(from);
  const undated = pending.find(({ date }) => date == null);
  const lastDate = pending.reduce((last, { date }) => (date != null && date > last ? date : last), "");
  const plan = planDays(from);
  for (let i = 0; ; i++) {
    const date = plusDays(from, i);
    if (undated === undefined && date > lastDate) return undefined;
    // An undated word gives way to the options of a special day.
    if (plan[i]?.entry?.date == null) {
      const option = pending.find((entry) => entry.date === date);
      if (option !== undefined) return option;
    }
    if (plan[i]?.entry === undefined && undated !== undefined) return undated;
  }
}
