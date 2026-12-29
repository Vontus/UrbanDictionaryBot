import type { InlineKeyboardButton, InlineKeyboardMarkup } from "../../shared/telegram/types";
import { addDays, formatDate, isSameDay } from "./date";
import type { Period } from "./report";

/** Never found in definition buttons, whose data is base64. */
const PREFIX = "stats:";
const TODAY = "today";
const PERIOD_LABELS: Record<Period, string> = { week: "7 days", month: "30 days", year: "365 days" };

const month = new Intl.DateTimeFormat("en-GB", { month: "short" });
const button = (text: string, view: string): InlineKeyboardButton => ({
  text,
  callback_data: PREFIX + view,
});

/** The view a button asks for, as `/stats` would take it. Null for other buttons. */
export function parseStatsButton(data: string | undefined): string | null {
  return data?.startsWith(PREFIX) ? data.slice(PREFIX.length) : null;
}

/** Buttons to move between days and periods. `current` is the view on screen. */
export function statsKeyboard(current: Date | Period, now = new Date()): InlineKeyboardMarkup {
  const isDay = current instanceof Date;
  const mark = (text: string, active: boolean): string => (active ? `· ${text} ·` : text);
  const dayButton = (date: Date, label: (day: string) => string): InlineKeyboardButton =>
    button(label(`${date.getDate()} ${month.format(date)}`), formatDate(date));

  // From a period, the only day offered is yesterday, the last complete one.
  const day = isDay ? current : now;
  const days = [dayButton(addDays(day, -1), (d) => `◀ ${d}`)];
  if (formatDate(day) < formatDate(now)) days.push(dayButton(addDays(day, 1), (d) => `${d} ▶`));

  return {
    inline_keyboard: [
      days,
      [
        button(mark("Today", isDay && isSameDay(current, now)), TODAY),
        ...Object.entries(PERIOD_LABELS).map(([period, label]) =>
          button(mark(label, current === period), period),
        ),
      ],
    ],
  };
}
