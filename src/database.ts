import * as fs from "fs";
import * as path from "path";
import { DatabaseSync } from "node:sqlite";
import { dataPath } from "./config";

export interface OpenedDatabase {
  db: DatabaseSync;
  /** Legacy JSON files that could not be read, so were not imported. */
  skippedFiles: string[];
}

interface LegacyUser {
  userId: number;
  interactions: { interactionType: string; amount: number }[];
}

let opened: OpenedDatabase | undefined;

/** The bot's database, opened on first use. */
export function getDatabase(): OpenedDatabase {
  return (opened ??= openDatabase(dataPath));
}

/** Opens `bot.db` in `folder`, creating or upgrading it if needed. */
export function openDatabase(folder: string): OpenedDatabase {
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, "bot.db");
  const oldFile = path.join(folder, "stats.db");
  if (!fs.existsSync(file) && fs.existsSync(oldFile)) rename(oldFile, file);

  const db = new DatabaseSync(file);
  try {
    // The bot and the queue script may write at the same time: wait, don't fail.
    db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL");
    const skippedFiles: string[] = [];
    // Each step runs once. Add new ones at the end and never reorder them.
    const steps = [createStats, createSentDefs, createWotdQueue, addExpires, addVotes, addReason];
    const getVersion = db.prepare("PRAGMA user_version");
    for (let done = false; !done; ) {
      // All or nothing, so an interrupted step starts again from scratch. Takes
      // the lock before reading the version, as another process may be upgrading.
      db.exec("BEGIN IMMEDIATE");
      try {
        const { user_version: version } = getVersion.get() as { user_version: number };
        done = version >= steps.length;
        if (!done) {
          steps[version](db, folder, skippedFiles);
          db.exec(`PRAGMA user_version = ${version + 1}`);
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
    return { db, skippedFiles };
  } catch (error) {
    db.close();
    throw error;
  }
}

function rename(from: string, to: string): void {
  // Recent data may still be in the -wal file, which is tied to the old name.
  // Leaving WAL mode moves it into the main file and deletes the -wal.
  const db = new DatabaseSync(from);
  try {
    db.exec("PRAGMA journal_mode = DELETE");
  } finally {
    db.close();
  }
  if (fs.existsSync(`${from}-wal`)) throw new Error(`${from} is in use, cannot rename it`);
  fs.renameSync(from, to);
}

function createStats(db: DatabaseSync, folder: string, skippedFiles: string[]): void {
  db.exec(`
    CREATE TABLE daily (
      date TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      amount INTEGER NOT NULL,
      PRIMARY KEY (date, user_id, type)
    ) WITHOUT ROWID;
    CREATE INDEX daily_user_date ON daily (user_id, date);
  `);
  const insert = db.prepare(`
    INSERT INTO daily (date, user_id, type, amount) VALUES (?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET amount = amount + excluded.amount
  `);
  const statsFolder = path.join(folder, "stats");
  if (!fs.existsSync(statsFolder)) return;
  for (const name of fs.readdirSync(statsFolder)) {
    if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(name)) continue;
    const users = parseLegacyStats(fs.readFileSync(path.join(statsFolder, name), "utf8"));
    if (users == null) {
      skippedFiles.push(name);
      continue;
    }
    for (const { userId, interactions } of users) {
      for (const { interactionType, amount } of interactions) {
        insert.run(name.slice(0, 10), userId, interactionType, amount);
      }
    }
  }
}

function parseLegacyStats(text: string): LegacyUser[] | null {
  // Overlapping writes could leave remains of a longer version after the end
  // of the list, which is the first bracket at the start of a line.
  const end = text.indexOf("\n]");
  for (const candidate of [text, text.slice(0, end + 2)]) {
    try {
      const data: unknown = JSON.parse(candidate);
      if (Array.isArray(data)) return data as LegacyUser[];
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

function createSentDefs(db: DatabaseSync, folder: string, skippedFiles: string[]): void {
  // `word` is HTML-encoded, as sent. The IDs from channel.json have no word or date.
  db.exec(`
    CREATE TABLE sent_defs (
      def_id INTEGER PRIMARY KEY,
      word TEXT,
      sent_at TEXT
    )
  `);
  const file = path.join(folder, "channel.json");
  if (!fs.existsSync(file)) return;
  let ids: unknown;
  try {
    ids = (JSON.parse(fs.readFileSync(file, "utf8")) as { sentDefIds?: unknown } | null)?.sentDefIds;
  } catch {
    // Reported below.
  }
  if (!Array.isArray(ids) || !ids.every(Number.isInteger)) {
    skippedFiles.push("channel.json");
    return;
  }
  const insert = db.prepare("INSERT OR IGNORE INTO sent_defs (def_id) VALUES (?)");
  for (const id of ids as number[]) insert.run(id);
}

function createWotdQueue(db: DatabaseSync): void {
  // `id` keeps the order in which words were added. `word` is plain text. A word
  // is skipped when another one is approved for its date. `reviewed_at`
  // only gives the order of the decisions. The second table has the messages of
  // the word on screen in a review.
  db.exec(`
    CREATE TABLE wotd_queue (
      id INTEGER PRIMARY KEY,
      def_id INTEGER NOT NULL UNIQUE,
      word TEXT NOT NULL,
      date TEXT,
      occasion TEXT,
      gif TEXT,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'skipped')),
      reviewed_at INTEGER
    );
    CREATE TABLE wotd_review_messages (
      message_id INTEGER PRIMARY KEY,
      def_id INTEGER NOT NULL
    );
  `);
}

function addExpires(db: DatabaseSync): void {
  // Last day on which a word about a current topic can be posted.
  db.exec("ALTER TABLE wotd_queue ADD COLUMN expires TEXT");
}

function addVotes(db: DatabaseSync): void {
  // The votes on UD when they were last read, which its API does not give.
  db.exec("ALTER TABLE wotd_queue ADD COLUMN upvotes INTEGER");
  db.exec("ALTER TABLE wotd_queue ADD COLUMN downvotes INTEGER");
}

function addReason(db: DatabaseSync): void {
  // Why a word was rejected, to choose better ones.
  db.exec("ALTER TABLE wotd_queue ADD COLUMN reason TEXT");
}
