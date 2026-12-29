import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "../../database";
import { StatsStore } from "./store";
import { InteractionType } from "./types";

let dir: string;
let db: DatabaseSync;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "udbot-stats-"));
  db = openDatabase(dir).db;
});

afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true });
});

describe("StatsStore", () => {
  it("adds up interactions and counts each user once", () => {
    const s = new StatsStore(db);
    s.add("2026-01-01", 1, InteractionType.Message);
    s.add("2026-01-01", 1, InteractionType.Message);
    s.add("2026-01-02", 1, InteractionType.ButtonClick);
    s.add("2026-01-02", 2, InteractionType.InlineQuery);
    expect(s.totals("2026-01-01", "2026-01-02")).toEqual({
      users: 2,
      newUsers: 2,
      messages: 2,
      buttonClicks: 1,
      inlineQueries: 1,
    });
    expect(s.totals("2026-01-02", "2026-01-02")).toMatchObject({ users: 2, newUsers: 1, messages: 0 });
    expect([...s.usersByDay("2026-01-01", "2026-01-03")]).toEqual([
      ["2026-01-01", 1],
      ["2026-01-02", 2],
    ]);
  });

  it("returns zeros without data", () => {
    const s = new StatsStore(db);
    expect(s.firstDate()).toBeNull();
    expect(s.totals("2026-01-01", "2026-01-01")).toEqual({
      users: 0,
      newUsers: 0,
      messages: 0,
      buttonClicks: 0,
      inlineQueries: 0,
    });
  });
});
