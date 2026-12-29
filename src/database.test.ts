import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { openDatabase, OpenedDatabase } from "./database";

let dir: string;
let opened: DatabaseSync[];

const open = (): OpenedDatabase => {
  const result = openDatabase(dir);
  opened.push(result.db);
  return result;
};
const write = (name: string, content: unknown): void => {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content, null, 2));
};
const user = (userId: unknown, amount: number): unknown => ({
  userId,
  interactions: [{ interactionType: "messages", amount }],
});
const total = (db: DatabaseSync): unknown =>
  db.prepare("SELECT SUM(amount) AS n FROM daily").get()?.n;
const sentIds = (db: DatabaseSync): unknown[] =>
  db.prepare("SELECT def_id FROM sent_defs ORDER BY def_id").all().map((r) => r.def_id);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "udbot-db-"));
  opened = [];
});

afterEach(() => {
  for (const db of opened) if (db.isOpen) db.close();
  fs.rmSync(dir, { recursive: true });
});

describe("openDatabase", () => {
  it("imports the legacy files only once and leaves them untouched", () => {
    write("stats/2026-01-01.json", [user(1, 3), user(6255651392, 2)]);
    write("channel.json", { sentDefIds: [30, 10, 20] });
    const before = fs.readFileSync(path.join(dir, "channel.json"), "utf8");
    open().db.close();
    const { db, skippedFiles } = open();
    expect(total(db)).toBe(5);
    expect(sentIds(db)).toEqual([10, 20, 30]);
    expect(skippedFiles).toEqual([]);
    expect(fs.readFileSync(path.join(dir, "channel.json"), "utf8")).toBe(before);
  });

  it("recovers stats with leftovers at the end and reports unreadable files", () => {
    write("stats/2026-01-01.json", JSON.stringify([user(1, 3)], null, 2) + "]");
    write("stats/2026-01-02.json", "[{");
    write("channel.json", '{"sentDefIds": [1');
    const { db, skippedFiles } = open();
    expect(total(db)).toBe(3);
    expect(sentIds(db)).toEqual([]);
    expect(skippedFiles).toEqual(["2026-01-02.json", "channel.json"]);
  });

  it("starts an import again if it failed halfway", () => {
    write("stats/2026-01-01.json", [user(1, 3)]);
    write("stats/2026-01-02.json", [user(null, 1)]);
    expect(open).toThrow();
    write("stats/2026-01-02.json", [user(1, 1)]);
    expect(total(open().db)).toBe(4);
  });

  it("upgrades stats.db, including data that is only in its -wal file", () => {
    // What version 1 left behind after being killed: the data never reached stats.db.
    const live = path.join(dir, "live.db");
    const old = new DatabaseSync(live);
    opened.push(old);
    old.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE daily (
        date TEXT NOT NULL, user_id INTEGER NOT NULL, type TEXT NOT NULL, amount INTEGER NOT NULL,
        PRIMARY KEY (date, user_id, type)
      ) WITHOUT ROWID;
      INSERT INTO daily VALUES ('2026-01-01', 1, 'messages', 9);
      PRAGMA user_version = 1;
    `);
    fs.copyFileSync(live, path.join(dir, "stats.db"));
    fs.copyFileSync(`${live}-wal`, path.join(dir, "stats.db-wal"));
    write("stats/2026-01-01.json", [user(1, 3)]);
    write("channel.json", { sentDefIds: [10] });

    const { db } = open();
    expect(total(db)).toBe(9);
    expect(sentIds(db)).toEqual([10]);
    expect(fs.readdirSync(dir).filter((f) => f.startsWith("stats.db"))).toEqual([]);
  });
});
