import { addDays, formatDate } from "../stats/date";
import { isOutdated, isTopical, listPending, listQueue, QueuedWotd } from "./queue";

export interface PlannedDay {
  date: string;
  /** Undefined if the word will be one of UD's picks. */
  entry: QueuedWotd | undefined;
}

export const plusDays = (date: string, days: number): string =>
  formatDate(addDays(new Date(`${date}T00:00:00`), days));

/**
 * The approved words day by day, from `from` until there are none left, in the
 * order of `getCandidates`. `assumed` is a word to count as approved.
 */
export function planDays(from: string, assumed?: number): PlannedDay[] {
  let left = listQueue().filter(
    (entry) => entry.status === "approved" || entry.defId === assumed,
  );
  const days: PlannedDay[] = [];
  for (let date = from; ; date = plusDays(date, 1)) {
    left = left.filter((entry) => !isOutdated(entry, date));
    if (left.length === 0) return days;
    const entry =
      left.find(isTopical) ??
      left.find((e) => e.date === date) ??
      left.find((e) => e.date == null);
    left = left.filter((e) => e !== entry && e.date !== date);
    days.push({ date, entry });
  }
}

/**
 * The word to review next: one for the first day from `from` that could get a
 * better word than it has. Days with nothing to review are left to UD. Words
 * about current topics are not included: see `startNews`.
 */
export function nextToReview(from: string): QueuedWotd | undefined {
  const pending = listPending(from).filter((entry) => !isTopical(entry));
  const plan = planDays(from);
  const lastDay = pending.reduce(
    (last, { date }) => (date != null && date > last ? date : last),
    "",
  );
  const undated = pending.find(({ date }) => date == null);
  for (let i = 0; ; i++) {
    const date = plusDays(from, i);
    if (undated === undefined && date > lastDay) return undefined;
    const planned = plan[i]?.entry;
    if (planned != null && (planned.date != null || isTopical(planned))) continue;
    const special = pending.find((entry) => entry.date === date);
    if (special !== undefined) return special;
    if (planned === undefined && undated !== undefined) return undated;
  }
}
