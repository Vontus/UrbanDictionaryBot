import encode from "../definitions/encoder";
import { addDays, formatDate } from "../stats/date";
import { dayLabel, occasionLabel } from "./labels";
import { listPending, listQueue, QueuedWotd } from "./queue";

// Keeps the message well under Telegram's limit.
const MAX_DAYS = 60;

/** The words of the coming days, starting on `from` (YYYY-MM-DD). */
export function queueReport(from: string): string {
  const upcoming = listQueue().filter(({ date }) => date == null || date >= from);
  const approved = upcoming.filter(({ status }) => status === "approved");
  const undated = approved.filter(({ date }) => date == null);
  const dated = new Map(
    approved.flatMap((entry) => (entry.date != null ? [[entry.date, entry]] : [])),
  );

  const lines = ["🗓 <b>Upcoming words</b>", ""];
  if (approved.length === 0) lines.push("None approved: UD picks will be posted");
  let inGap = false;
  for (let i = 0; undated.length + dated.size > 0; i++) {
    if (i === MAX_DAYS) {
      lines.push(`… and ${undated.length + dated.size} more`);
      break;
    }
    const date = formatDate(addDays(new Date(`${from}T00:00:00`), i));
    const entry = dated.get(date) ?? undated.shift();
    dated.delete(date);
    if (entry !== undefined) lines.push(wordLine(date, entry));
    else if (!inGap) lines.push(`▫️ ${dayLabel(date)} · <i>UD picks from here</i>`);
    inGap = entry === undefined;
  }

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
