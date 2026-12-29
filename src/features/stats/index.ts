import { StatsStore } from "./store";
import { dayReport, periodReport, Period, PERIOD_DAYS } from "./report";
import { formatDate, parseDate } from "./date";
import { statsKeyboard } from "./keyboard";
import { InteractionType } from "./types";
import { getDatabase } from "../../database";
import type { InlineKeyboardMarkup } from "../../shared/telegram/types";

export { InteractionType } from "./types";
export { yesterday } from "./date";
export { parseStatsButton, statsKeyboard } from "./keyboard";

let store: StatsStore | undefined;

function getStore(): StatsStore {
  return (store ??= new StatsStore(getDatabase().db));
}

// Async so that a database error rejects instead of being thrown at the caller.
export async function addStats(userId: number, interactionType: InteractionType): Promise<void> {
  getStore().add(formatDate(new Date()), userId, interactionType);
}

export function isPeriod(value: string): value is Period {
  return Object.keys(PERIOD_DAYS).includes(value);
}

export function getDayReport(date: Date): string {
  return dayReport(getStore(), date);
}

export function getPeriodReport(period: Period): string {
  return periodReport(getStore(), period);
}

/**
 * What to show for `/stats <view>`: a date, a period or "today". Null if the
 * view is not valid.
 */
export function getStatsView(view: string): { text: string; keyboard: InlineKeyboardMarkup } | null {
  if (isPeriod(view)) return { text: getPeriodReport(view), keyboard: statsKeyboard(view) };
  const date = view === "today" ? new Date() : parseDate(view);
  return date && { text: getDayReport(date), keyboard: statsKeyboard(date) };
}
