import { StatsStore } from "./store";
import { dayReport, periodReport, Period, PERIOD_DAYS } from "./report";
import { formatDate } from "./date";
import { InteractionType } from "./types";
import { dataPath } from "../../config";

export { InteractionType } from "./types";
export { yesterday, parseDate } from "./date";

let store: StatsStore | undefined;

function getStore(): StatsStore {
  return (store ??= new StatsStore(dataPath));
}

/**
 * Opens the database, importing the legacy JSON files the first time. Returns
 * the names of the files that could not be read.
 */
export function initStats(): string[] {
  return getStore().skippedFiles;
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
