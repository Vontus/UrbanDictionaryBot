import * as fs from "fs";
import * as path from "path";
import { DatabaseSync } from "node:sqlite";
import { IStatsData, InteractionType } from "./types";

/** Dates are `YYYY-MM-DD` strings and ranges include both ends. */
export interface Totals {
  users: number;
  newUsers: number;
  messages: number;
  buttonClicks: number;
  inlineQueries: number;
}

const SCHEMA = `
  CREATE TABLE daily (
    date TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    amount INTEGER NOT NULL,
    PRIMARY KEY (date, user_id, type)
  ) WITHOUT ROWID;
  CREATE INDEX daily_user_date ON daily (user_id, date);
`;

const ADD = `
  INSERT INTO daily (date, user_id, type, amount) VALUES (?, ?, ?, ?)
  ON CONFLICT DO UPDATE SET amount = amount + excluded.amount
`;

export class StatsStore {
  /** Legacy files that could not be imported when the database was created. */
  readonly skippedFiles: string[] = [];
  private db: DatabaseSync;

  constructor(dataPath: string) {
    fs.mkdirSync(dataPath, { recursive: true });
    this.db = new DatabaseSync(path.join(dataPath, "stats.db"));
    try {
      this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL");
      const { user_version: version } = this.db.prepare("PRAGMA user_version").get() as {
        user_version: number;
      };
      if (version === 0) this.create(path.join(dataPath, "stats"));
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }

  add(date: string, userId: number, type: InteractionType, amount = 1): void {
    this.db.prepare(ADD).run(date, userId, type, amount);
  }

  totals(from: string, to: string): Totals {
    const row = this.db
      .prepare(
        `SELECT
          COUNT(DISTINCT user_id) AS users,
          (SELECT COUNT(*) FROM (
            SELECT 1 FROM daily GROUP BY user_id HAVING MIN(date) BETWEEN :from AND :to
          )) AS newUsers,
          COALESCE(SUM(amount) FILTER (WHERE type = '${InteractionType.Message}'), 0) AS messages,
          COALESCE(SUM(amount) FILTER (WHERE type = '${InteractionType.ButtonClick}'), 0) AS buttonClicks,
          COALESCE(SUM(amount) FILTER (WHERE type = '${InteractionType.InlineQuery}'), 0) AS inlineQueries
        FROM daily WHERE date BETWEEN :from AND :to`,
      )
      .get({ from, to });
    return { ...row } as unknown as Totals;
  }

  /** Unique users of each day. Days without activity are left out. */
  usersByDay(from: string, to: string): Map<string, number> {
    const rows = this.db
      .prepare(
        `SELECT date, COUNT(DISTINCT user_id) AS users FROM daily
         WHERE date BETWEEN ? AND ? GROUP BY date`,
      )
      .all(from, to) as unknown as { date: string; users: number }[];
    return new Map(rows.map((r) => [r.date, r.users]));
  }

  firstDate(): string | null {
    const row = this.db.prepare("SELECT MIN(date) AS date FROM daily").get();
    return (row as { date: string | null }).date;
  }

  /**
   * Creates the table and imports the legacy JSON files, all or nothing, so an
   * interrupted import starts again from scratch. The files are never modified.
   */
  private create(legacyFolder: string): void {
    this.db.exec("BEGIN");
    try {
      this.db.exec(SCHEMA);
      const insert = this.db.prepare(ADD);
      for (const { name, date } of legacyFiles(legacyFolder)) {
        const users = parseLegacy(fs.readFileSync(path.join(legacyFolder, name), "utf8"));
        if (users == null) {
          this.skippedFiles.push(name);
          continue;
        }
        for (const { userId, interactions } of users) {
          for (const { interactionType, amount } of interactions) {
            insert.run(date, userId, interactionType, amount);
          }
        }
      }
      this.db.exec("PRAGMA user_version = 1; COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

function legacyFiles(folder: string): { name: string; date: string }[] {
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .map((name) => ({ name, date: name.slice(0, 10) }));
}

function parseLegacy(text: string): IStatsData[] | null {
  // Overlapping writes could leave remains of a longer version after the end
  // of the list, which is the first bracket at the start of a line.
  const end = text.indexOf("\n]");
  for (const candidate of [text, text.slice(0, end + 2)]) {
    try {
      const data: unknown = JSON.parse(candidate);
      if (Array.isArray(data)) return data as IStatsData[];
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}
