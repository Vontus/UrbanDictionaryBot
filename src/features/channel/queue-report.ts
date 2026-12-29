import encode from "../definitions/encoder";
import { addDays, formatDate } from "../stats/date";
import { dayLabel, occasionLabel } from "./labels";
import { listPending, listQueue, QueuedWotd } from "./queue";

// Keeps the message well under Telegram's limit.
const MAX_DAYS = 60;
const WARNING_DAYS = 7;

interface PlannedDay {
  date: string;
  /** Undefined if the word will be one of UD's picks. */
  entry: QueuedWotd | undefined;
}

const plusDays = (date: string, days: number): string =>
  formatDate(addDays(new Date(`${date}T00:00:00`), days));

/** The approved words day by day, from `from` until there are none left. */
function planDays(from: string): PlannedDay[] {
  const approved = listQueue().filter(({ status }) => status === "approved");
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

/** The last day before the first one left to UD, and the last special day. */
function getLimits(days: PlannedDay[]): { covered?: string; special?: string } {
  const gap = days.findIndex(({ entry }) => entry === undefined);
  const covered = gap === -1 ? days : days.slice(0, gap);
  return {
    covered: covered[covered.length - 1]?.date,
    special: days.filter(({ entry }) => entry?.date != null).pop()?.date,
  };
}

/** What runs out within a week of `from`, or null if nothing does. */
export function supplyWarning(from: string): string | null {
  const { covered, special } = getLimits(planDays(from));
  const isNear = (date: string | undefined): boolean =>
    date === undefined || date <= plusDays(from, WARNING_DAYS);
  const lines: string[] = [];
  if (isNear(covered)) {
    lines.push(
      covered !== undefined
        ? `⏳ Our words run out after ${dayLabel(covered)}`
        : "⏳ There are no words of ours for the next post",
    );
  }
  if (isNear(special)) {
    lines.push(
      special !== undefined
        ? `⭐ There are no special days ready after ${dayLabel(special)}`
        : "⭐ There are no special days ready",
    );
  }
  if (lines.length === 0) return null;
  const pending = listPending().length;
  lines.push(pending > 0 ? `📝 ${pending} waiting for your /review` : "📝 Time for a new batch");
  return lines.join("\n");
}

/** The words of the coming days, starting on `from` (YYYY-MM-DD). */
export function queueReport(from: string): string {
  const upcoming = listQueue().filter(({ date }) => date == null || date >= from);
  const days = planDays(from);
  const { covered, special: lastSpecial } = getLimits(days);

  const lines = ["🗓 <b>Upcoming words</b>", ""];
  if (days.length === 0) lines.push("None approved: UD picks will be posted");
  if (covered !== undefined) lines.push(`⏳ Our words last until <b>${dayLabel(covered)}</b>`);
  if (lastSpecial !== undefined) lines.push(`⭐ Last special day: <b>${dayLabel(lastSpecial)}</b>`);
  if (days.length > 0) lines.push("");
  let inGap = false;
  for (const { date, entry } of days.slice(0, MAX_DAYS)) {
    if (entry !== undefined) lines.push(wordLine(date, entry));
    else if (!inGap) lines.push(`▫️ ${dayLabel(date)} · <i>UD picks from here</i>`);
    inGap = entry === undefined;
  }
  const hidden = days.slice(MAX_DAYS).filter(({ entry }) => entry !== undefined).length;
  if (hidden > 0) lines.push(`… and ${hidden} more`);

  const special = new Map<string, QueuedWotd[]>();
  for (const entry of upcoming) {
    if (entry.date != null) special.set(entry.date, [...(special.get(entry.date) ?? []), entry]);
  }
  const uncovered = [...special].filter(([, all]) => !all.some((e) => e.status === "approved"));
  if (uncovered.length > 0) {
    lines.push("", "⚠️ <b>Special days without a word</b>");
    for (const [date, all] of uncovered) {
      const options = all.filter(({ status }) => status === "pending").length;
      const state = options > 0 ? `${options} to review` : "all rejected";
      lines.push(`${dayLabel(date)}${occasionLabel(all[0])}: ${state}`);
    }
  }

  const pending = listPending().length;
  lines.push("", pending > 0 ? `📝 ${pending} to review: /review` : "📝 Nothing to review");
  lines.push("<i>⭐ special day · 🎞 has a GIF</i>");
  return lines.join("\n");
}

function wordLine(date: string, entry: QueuedWotd): string {
  const icon = entry.date != null ? "⭐" : "▫️";
  const gif = entry.gif != null ? " 🎞" : "";
  return `${icon} ${dayLabel(date)} · <b>${encode(entry.word)}</b>${gif}${occasionLabel(entry)}`;
}
