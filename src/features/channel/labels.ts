import encode from "../definitions/encoder";
import { addDays, formatDate } from "../stats/date";
import type { QueuedWotd } from "./queue";

const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short" });
const month = new Intl.DateTimeFormat("en-GB", { month: "short" });

/** "2027-02-14" as "Sun 14 Feb". */
export function dayLabel(date: string): string {
  const day = new Date(`${date}T00:00:00`);
  return `${weekday.format(day)} ${day.getDate()} ${month.format(day)}`;
}

/** "today", "tomorrow" or "on Sun 14 Feb". */
export function whenLabel(date: string): string {
  if (date === formatDate(new Date())) return "today";
  return date === formatDate(addDays(new Date(), 1)) ? "tomorrow" : `on ${dayLabel(date)}`;
}

export const occasionLabel = ({ occasion }: QueuedWotd): string =>
  occasion != null ? ` · ${encode(occasion)}` : "";

export const votesLabel = (entry: QueuedWotd): string =>
  `👍 ${entry.upvotes ?? 0} · 👎 ${entry.downvotes ?? 0}`;
