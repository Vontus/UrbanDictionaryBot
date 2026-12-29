import encode from "../definitions/encoder";
import { dayLabel, occasionLabel, whenLabel } from "./labels";
import { planDays, PlannedDay, plusDays } from "./plan";
import { isOutdated, isTopical, listPending, listQueue, QueuedWotd } from "./queue";
import { reviewButton } from "./review-button";
import type { InlineKeyboardButton, InlineKeyboardMarkup } from "../../shared/telegram/types";

// Keeps the message well under Telegram's limit.
const MAX_DAYS = 60;
const BUTTONS_PER_ROW = 8;
const WARNING_DAYS = 7;

function countPending(from: string): { topical: number; rest: number } {
  const pending = listPending(from);
  const topical = pending.filter(isTopical).length;
  return { topical, rest: pending.length - topical };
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

/** What runs out within a week of `from` or needs a prompt review, if anything. */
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
  const { topical, rest } = countPending(from);
  if (lines.length > 0) {
    lines.push(rest > 0 ? `📝 ${rest} waiting for your /review` : "📝 Time for a new batch");
  }
  if (topical > 0) lines.unshift(`📰 ${topical} about current topics to post ${whenLabel(from)}: /news`);
  return lines.length > 0 ? lines.join("\n") : null;
}

/**
 * The words of the coming days, starting on `from` (YYYY-MM-DD). When editing,
 * they are numbered and have buttons to open them.
 */
export function queueScreen(
  from: string,
  editing: boolean,
): { text: string; reply_markup: InlineKeyboardMarkup } {
  const words = planDays(from)
    .slice(0, MAX_DAYS)
    .flatMap(({ entry }) => (entry !== undefined ? [entry] : []));
  const rows: InlineKeyboardButton[][] = [];
  if (editing) {
    for (let i = 0; i < words.length; i += BUTTONS_PER_ROW) {
      rows.push(
        words
          .slice(i, i + BUTTONS_PER_ROW)
          .map(({ defId }, j) => reviewButton(`${i + j + 1}`, "open", defId)),
      );
    }
    rows.push([reviewButton("⬅️ Done", "list")]);
  } else if (words.length > 0) {
    rows.push([reviewButton("✏️ Change a word", "edit")]);
  }
  return { text: queueReport(from, editing), reply_markup: { inline_keyboard: rows } };
}

export function queueReport(from: string, numbered = false): string {
  const upcoming = listQueue().filter((entry) => !isOutdated(entry, from));
  const days = planDays(from);
  const { covered, special: lastSpecial } = getLimits(days);

  const lines = ["🗓 <b>Upcoming words</b>", ""];
  if (days.length === 0) lines.push("None approved: UD picks will be posted");
  if (covered !== undefined) lines.push(`⏳ Our words last until <b>${dayLabel(covered)}</b>`);
  if (lastSpecial !== undefined) lines.push(`⭐ Last special day: <b>${dayLabel(lastSpecial)}</b>`);
  if (days.length > 0) lines.push("");
  let inGap = false;
  let number = 0;
  for (const { date, entry } of days.slice(0, MAX_DAYS)) {
    if (entry !== undefined) {
      lines.push((numbered ? `${++number}. ` : "") + wordLine(date, entry));
    } else if (!inGap) {
      lines.push(`▫️ ${dayLabel(date)} · <i>UD picks from here</i>`);
    }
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

  const { topical, rest } = countPending(from);
  lines.push("", rest > 0 ? `📝 ${rest} to review: /review` : "📝 Nothing to review");
  if (topical > 0) lines.push(`📰 ${topical} about current topics: /news`);
  lines.push("<i>⭐ special day · 📰 current topic · 🎞 has a GIF</i>");
  return lines.join("\n");
}

function wordLine(date: string, entry: QueuedWotd): string {
  const icon = entry.date != null ? "⭐" : entry.expires != null ? "📰" : "▫️";
  const gif = entry.gif != null ? " 🎞" : "";
  return `${icon} ${dayLabel(date)} · <b>${encode(entry.word)}</b>${gif}${occasionLabel(entry)}`;
}
