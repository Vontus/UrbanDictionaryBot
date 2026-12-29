import type { DatabaseSync } from "node:sqlite";
import { InteractionType } from "./types";

/** Dates are `YYYY-MM-DD` strings and ranges include both ends. */
export interface Totals {
  users: number;
  newUsers: number;
  messages: number;
  buttonClicks: number;
  inlineQueries: number;
}

const ADD = `
  INSERT INTO daily (date, user_id, type, amount) VALUES (?, ?, ?, ?)
  ON CONFLICT DO UPDATE SET amount = amount + excluded.amount
`;

export class StatsStore {
  constructor(private db: DatabaseSync) {}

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
}
