import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { getDatabase } from "../../database";
import UrbanApi from "../definitions/api";
import encode from "../definitions/encoder";
import { addDays, formatDate, parseDate } from "../stats/date";
import { describeError } from "../../shared/retry";

export interface QueuedWotd {
  defId: number;
  word: string;
  /** YYYY-MM-DD. Posted only on that day; without it, on the first free one. */
  date: string | null;
  /** Last day to post a word about a current topic: the day of the batch or the next one. */
  expires: string | null;
  /** What is special about `date`, or the news behind `expires`. Only the admin sees it. */
  occasion: string | null;
  /** A link, or the Telegram file id of a GIF sent to this bot. */
  gif: string | null;
  /** Votes on UD when they were last read, or null if they never were. */
  upvotes: number | null;
  downvotes: number | null;
  /** Why it was rejected, if the admin said so. */
  reason: string | null;
  status: Status;
}

/** Only approved words are posted. Skipped: another one was approved for its date. */
export type Status = "pending" | "approved" | "rejected" | "skipped";

const dateSchema = z
  .string()
  .refine((date) => parseDate(date) != null, "must be a real date as YYYY-MM-DD")
  .nullish()
  .transform((date) => date ?? null);

const countSchema = z.number().int().nonnegative();
const votesSchema = z.object({ up: countSchema, down: countSchema }).strict();

const votesListSchema = z
  .array(votesSchema.extend({ defId: z.number().int().positive() }).strict())
  .min(1);

const batchSchema = z
  .array(
    z
      .object({
        defId: z.number().int().positive(),
        word: z.string().min(1),
        date: dateSchema,
        expires: dateSchema,
        occasion: z
          .string()
          .nullish()
          .transform((occasion) => occasion ?? null),
        gif: z
          .string()
          .regex(/^https:\/\/\S+$/, "must be an https link")
          .nullish()
          .transform((gif) => gif ?? null),
        votes: votesSchema.nullish(),
      })
      // Rejects typos such as "dates", which would post the word on any day.
      .strict()
      .refine(({ date, expires }) => date == null || expires == null, {
        message: "cannot have both date and expires",
      })
      .refine(({ expires, occasion }) => expires == null || occasion != null, {
        message: "needs an occasion saying which current topic it is about",
      }),
  )
  .min(1);

const SELECT_UNSENT = `
  SELECT def_id AS defId, word, date, expires, occasion, gif, upvotes, downvotes, reason, status
  FROM wotd_queue
  WHERE def_id NOT IN (SELECT def_id FROM sent_defs)
`;

const select = (condition: string, ...params: (string | number)[]): QueuedWotd[] =>
  getDatabase()
    .db.prepare(`${SELECT_UNSENT} ${condition}`)
    .all(...params) as unknown as QueuedWotd[];

/**
 * Approved words that can be posted on `date`, in order: those about current
 * topics (the first to expire goes first), its own and the rest.
 */
export function getCandidates(date: string): QueuedWotd[] {
  return select(
    `AND status = 'approved' AND (date IS NULL OR date = ?) AND (expires IS NULL OR expires >= ?)
     ORDER BY expires IS NULL, expires, date IS NULL, id`,
    date,
    date,
  );
}

/** Unsent words in any status, in the same order. Includes those out of date. */
export function listQueue(): QueuedWotd[] {
  return select("ORDER BY date IS NULL, date, expires IS NULL, expires, id");
}

/** True if the word can no longer be posted on `from` or later. */
export const isOutdated = ({ date, expires }: QueuedWotd, from: string): boolean =>
  (date ?? expires ?? from) < from;

/** Words about current topics are chosen on the day itself, apart from the rest. */
export const isTopical = ({ expires }: QueuedWotd): boolean => expires != null;

/** The words it competes with, itself included: only one of them is posted. */
export function getOptions(entry: QueuedWotd): QueuedWotd[] {
  const today = formatDate(new Date());
  if (isTopical(entry)) {
    return listQueue().filter((other) => isTopical(other) && !isOutdated(other, today));
  }
  return listQueue().filter(({ defId, date }) =>
    entry.date != null ? date === entry.date : defId === entry.defId,
  );
}

/** Words to review that can still be posted on `from` or later. */
export function listPending(from = formatDate(new Date())): QueuedWotd[] {
  return listQueue().filter((entry) => entry.status === "pending" && !isOutdated(entry, from));
}

/** A word of the queue that has not been posted. */
export function getQueued(defId: number): QueuedWotd | undefined {
  return select("AND def_id = ?", defId)[0];
}

/**
 * Changes the status of a word, and of its other options: they are skipped when
 * it is approved, and offered again if none is left approved. False if nothing
 * changed.
 */
export function setStatus(defId: number, status: Exclude<Status, "skipped">): boolean {
  const entry = getQueued(defId);
  if (entry === undefined || entry.status === status) return false;
  const others = getOptions(entry).filter((other) => other.defId !== defId);
  inTransaction((db) => {
    db.prepare(
      `UPDATE wotd_queue SET status = ?, reason = NULL, reviewed_at = CASE WHEN ? = 'pending' THEN NULL
         ELSE (SELECT COALESCE(MAX(reviewed_at), 0) + 1 FROM wotd_queue) END
       WHERE def_id = ?`,
    ).run(status, status, defId);
    const update = db.prepare("UPDATE wotd_queue SET status = ? WHERE def_id = ?");
    if (status === "approved") {
      for (const other of others) {
        if (other.status !== "rejected") update.run("skipped", other.defId);
      }
    } else if (!others.some((other) => other.status === "approved")) {
      for (const other of others) {
        if (other.status === "skipped") update.run("pending", other.defId);
      }
    }
  });
  return true;
}

/** Rejects every pending option of a word, as a single decision. */
export function rejectOptions(entry: QueuedWotd): void {
  const pending = getOptions(entry).filter(({ status }) => status === "pending");
  inTransaction((db) => {
    const row = db
      .prepare("SELECT COALESCE(MAX(reviewed_at), 0) + 1 AS decision FROM wotd_queue")
      .get() as { decision: number };
    const reject = db.prepare(
      "UPDATE wotd_queue SET status = 'rejected', reviewed_at = ? WHERE def_id = ?",
    );
    for (const { defId } of pending) reject.run(row.decision, defId);
  });
}

/**
 * Adds why a word was rejected, after any reason it already had. It applies to
 * all the options rejected with it. False if it is not rejected.
 */
export function addReason(defId: number, reason: string): boolean {
  const { changes } = getDatabase()
    .db.prepare(
      `UPDATE wotd_queue SET reason = CASE WHEN reason IS NULL THEN ? ELSE reason || ': ' || ? END
       WHERE status = 'rejected'
         AND reviewed_at = (SELECT reviewed_at FROM wotd_queue WHERE def_id = ?)`,
    )
    .run(reason, reason, defId);
  return Number(changes) > 0;
}

/** Makes the words of a decision pending again, with the options it skipped. */
export function undoDecision(entry: QueuedWotd): void {
  const { db } = getDatabase();
  const others = db
    .prepare(
      `SELECT def_id AS defId FROM wotd_queue
       WHERE reviewed_at = (SELECT reviewed_at FROM wotd_queue WHERE def_id = ?)`,
    )
    .all(entry.defId);
  for (const { defId } of others) setStatus(defId as number, "pending");
}

/** Moves a word to the end of the queue. */
export function postpone(defId: number): void {
  getDatabase()
    .db.prepare(
      "UPDATE wotd_queue SET id = (SELECT MAX(id) + 1 FROM wotd_queue) WHERE def_id = ?",
    )
    .run(defId);
}

/** Changes or removes the GIF of a word. */
export function setGif(defId: number, gif: string | null): void {
  getDatabase().db.prepare("UPDATE wotd_queue SET gif = ? WHERE def_id = ?").run(gif, defId);
}

/**
 * Saves the votes of words of the queue: a list of `{ defId, up, down }`. All or
 * nothing: returns the problems found.
 */
export function saveVotes(input: unknown): string[] {
  const parsed = votesListSchema.safeParse(input);
  if (!parsed.success) return describeIssues(parsed.error);
  const problems = parsed.data
    .filter(({ defId }) => getQueued(defId) === undefined)
    .map(({ defId }) => `${defId}: not in the queue`);
  if (problems.length > 0) return problems;
  inTransaction((db) => {
    const update = db.prepare(
      "UPDATE wotd_queue SET upvotes = ?, downvotes = ? WHERE def_id = ?",
    );
    for (const { defId, up, down } of parsed.data) update.run(up, down, defId);
  });
  return [];
}

const describeIssues = (error: z.ZodError): string[] =>
  error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);

function inTransaction(run: (db: DatabaseSync) => void): void {
  const { db } = getDatabase();
  db.exec("BEGIN IMMEDIATE");
  try {
    run(db);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** The last word approved or rejected, unless it has already been posted. */
export function getLastReviewed(): QueuedWotd | undefined {
  return select("AND reviewed_at IS NOT NULL ORDER BY reviewed_at DESC, id LIMIT 1")[0];
}

/** Records a message on screen. `defId` is null if it is not about a word. */
export function saveReviewMessage(messageId: number, defId: number | null): void {
  getDatabase()
    .db.prepare("INSERT OR REPLACE INTO wotd_review_messages (message_id, def_id) VALUES (?, ?)")
    .run(messageId, defId ?? 0);
}

export function getReviewMessages(): number[] {
  return getDatabase()
    .db.prepare("SELECT message_id AS id FROM wotd_review_messages ORDER BY message_id")
    .all()
    .map(({ id }) => id as number);
}

export function forgetReviewMessages(messageIds: number[]): void {
  const forget = getDatabase().db.prepare("DELETE FROM wotd_review_messages WHERE message_id = ?");
  for (const id of messageIds) forget.run(id);
}

/** The word that a message on screen is about. */
export function getWordOfMessage(messageId: number): QueuedWotd | undefined {
  const row = getDatabase()
    .db.prepare("SELECT def_id AS defId FROM wotd_review_messages WHERE message_id = ?")
    .get(messageId);
  return row != null ? getQueued(row.defId as number) : undefined;
}

/** The word on screen: the last one shown, if it is pending or approved. */
export function getWordOnScreen(): QueuedWotd | undefined {
  const row = getDatabase()
    .db.prepare("SELECT def_id AS defId FROM wotd_review_messages ORDER BY message_id DESC LIMIT 1")
    .get();
  const entry = row != null ? getQueued(row.defId as number) : undefined;
  if (entry === undefined || isOutdated(entry, formatDate(new Date()))) return undefined;
  return entry.status === "pending" || entry.status === "approved" ? entry : undefined;
}

/** False if it was not in the queue. */
export function removeFromQueue(defId: number): boolean {
  const { changes } = getDatabase().db.prepare("DELETE FROM wotd_queue WHERE def_id = ?").run(defId);
  return Number(changes) > 0;
}

/**
 * Adds a batch to be reviewed, after checking it against the database and Urban Dictionary.
 * All or nothing: returns the problems found, and saves only if there are none.
 */
export async function addToQueue(input: unknown): Promise<string[]> {
  const parsed = batchSchema.safeParse(input);
  if (!parsed.success) return describeIssues(parsed.error);

  const { db } = getDatabase();
  const isSent = db.prepare("SELECT 1 FROM sent_defs WHERE def_id = ?");
  const getStatus = db.prepare("SELECT status FROM wotd_queue WHERE def_id = ?");
  const today = formatDate(new Date());
  const tomorrow = formatDate(addDays(new Date(), 1));
  const ids = new Set<number>();
  const taken = new Set(
    listQueue()
      .filter(({ status }) => status === "approved")
      .map(({ date }) => date),
  );
  const problems: string[] = [];

  for (const { defId, word, date, expires } of parsed.data) {
    const report = (problem: string): number => problems.push(`${word} (${defId}): ${problem}`);

    if (ids.has(defId)) report("repeated in the batch");
    ids.add(defId);
    if (isSent.get(defId) !== undefined) report("already sent");
    const queued = getStatus.get(defId);
    if (queued !== undefined) report(`already in the queue, ${queued.status}`);
    if (expires != null && expires < today) report(`${expires} has already passed`);
    // They go before special days, so they must not linger. Tomorrow is for batches after today's post.
    if (expires != null && expires > tomorrow) report("current topics expire today or tomorrow");
    if (date != null) {
      if (date < today) report(`${date} has already passed`);
      if (taken.has(date)) report(`${date} already has an approved word`);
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

  inTransaction(() => {
    const insert = db.prepare(
      `INSERT INTO wotd_queue (def_id, word, date, expires, occasion, gif, upvotes, downvotes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const { defId, word, date, expires, occasion, gif, votes } of parsed.data) {
      insert.run(
        defId,
        word,
        date,
        expires,
        occasion,
        gif,
        votes?.up ?? null,
        votes?.down ?? null,
      );
    }
  });
  return [];
}
