import { readDay, writeDay } from "./store";
import { aggregate, addInteraction } from "./aggregator";

export { InteractionType } from "./types";
export { yesterday, parseDate, isSameDay, formatDate } from "./date";

let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs `task` after the ones before it. Updating a day rewrites its whole file,
 * so overlapping updates would overwrite each other.
 */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task);
  // A failure is reported to its caller and must not block later tasks.
  queue = result.catch(() => undefined);
  return result;
}

export function addStats(userId: number, interactionType: import("./types").InteractionType): Promise<void> {
  const today = new Date();
  return enqueue(async () =>
    writeDay(today, addInteraction(await readDay(today), userId, interactionType)),
  );
}

export async function getStatsFrom(date: Date): Promise<Record<string, number> & { "unique-users": number }> {
  return aggregate(await enqueue(() => readDay(date)));
}
