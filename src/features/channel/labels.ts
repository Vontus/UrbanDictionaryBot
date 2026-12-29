import encode from "../definitions/encoder";
import type { QueuedWotd } from "./queue";

const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short" });
const month = new Intl.DateTimeFormat("en-GB", { month: "short" });

/** "2027-02-14" as "Sun 14 Feb". */
export function dayLabel(date: string): string {
  const day = new Date(`${date}T00:00:00`);
  return `${weekday.format(day)} ${day.getDate()} ${month.format(day)}`;
}

export const occasionLabel = ({ occasion }: QueuedWotd): string =>
  occasion != null ? ` · ${encode(occasion)}` : "";

export const votesLabel = (entry?: QueuedWotd): string =>
  `👍 ${entry?.upvotes ?? 0} · 👎 ${entry?.downvotes ?? 0}`;
