import { z } from "zod";
import { getDatabase } from "../../database";
import UrbanApi from "../definitions/api";
import encode from "../definitions/encoder";
import { formatDate, parseDate } from "../stats/date";
import { describeError } from "../../shared/retry";

export interface QueuedWotd {
  defId: number;
  word: string;
  /** YYYY-MM-DD. Posted only on that day; without it, on the first free day. */
  date: string | null;
  gif: string | null;
}

const batchSchema = z
  .array(
    z
      .object({
        defId: z.number().int().positive(),
        word: z.string().min(1),
        date: z
          .string()
          .refine((date) => parseDate(date) != null, "must be a real date as YYYY-MM-DD")
          .nullish()
          .transform((date) => date ?? null),
        gif: z
          .string()
          .regex(/^https:\/\/\S+$/, "must be an https link")
          .nullish()
          .transform((gif) => gif ?? null),
      })
      // Rejects typos such as "dates", which would post the word on any day.
      .strict(),
  )
  .min(1);

const SELECT_UNSENT = `
  SELECT def_id AS defId, word, date, gif FROM wotd_queue
  WHERE def_id NOT IN (SELECT def_id FROM sent_defs)
`;

/** Unsent words that can be posted on `date`: first its own, then the undated. */
export function getCandidates(date: string): QueuedWotd[] {
  return getDatabase()
    .db.prepare(`${SELECT_UNSENT} AND (date IS NULL OR date = ?) ORDER BY date IS NULL, id`)
    .all(date) as unknown as QueuedWotd[];
}

/** Unsent words, dated ones first. Includes dates that have already passed. */
export function listQueue(): QueuedWotd[] {
  return getDatabase()
    .db.prepare(`${SELECT_UNSENT} ORDER BY date IS NULL, date, id`)
    .all() as unknown as QueuedWotd[];
}

export function countUndated(): number {
  return listQueue().filter(({ date }) => date == null).length;
}

/** False if it was not in the queue. */
export function removeFromQueue(defId: number): boolean {
  const { changes } = getDatabase().db.prepare("DELETE FROM wotd_queue WHERE def_id = ?").run(defId);
  return Number(changes) > 0;
}

/**
 * Adds a batch after checking it against the database and Urban Dictionary.
 * All or nothing: returns the problems found, and saves only if there are none.
 */
export async function addToQueue(input: unknown): Promise<string[]> {
  const parsed = batchSchema.safeParse(input);
  if (!parsed.success) {
    return parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  }

  const { db } = getDatabase();
  const isSent = db.prepare("SELECT 1 FROM sent_defs WHERE def_id = ?");
  const isQueued = db.prepare("SELECT 1 FROM wotd_queue WHERE def_id = ?");
  const today = formatDate(new Date());
  const ids = new Set<number>();
  const dates = new Set(listQueue().map(({ date }) => date));
  const problems: string[] = [];

  for (const { defId, word, date } of parsed.data) {
    const report = (problem: string): number => problems.push(`${word} (${defId}): ${problem}`);

    if (ids.has(defId)) report("repeated in the batch");
    ids.add(defId);
    if (isSent.get(defId) !== undefined) report("already sent");
    if (isQueued.get(defId) !== undefined) report("already queued");
    if (date != null) {
      if (date < today) report(`${date} has already passed`);
      if (dates.has(date)) report(`${date} is already taken`);
      dates.add(date);
    }

    try {
      const def = await UrbanApi.getById(defId);
      if (def === undefined) report("not found on UD");
      else if (def.word.toLowerCase() !== encode(word).toLowerCase()) {
        report(`UD has a different word, '${def.word}'`);
      }
    } catch (error) {
      report(`could not be checked on UD: ${describeError(error)}`);
    }
  }
  if (problems.length > 0) return problems;

  const insert = db.prepare("INSERT INTO wotd_queue (def_id, word, date, gif) VALUES (?, ?, ?, ?)");
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const { defId, word, date, gif } of parsed.data) insert.run(defId, word, date, gif);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return [];
}
