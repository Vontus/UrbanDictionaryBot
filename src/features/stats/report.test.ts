import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "../../database";
import { StatsStore } from "./store";
import { averages, dayReport, formatChange, periodReport, sparkline } from "./report";
import { addDays, formatDate } from "./date";
import { InteractionType } from "./types";

const now = new Date(2026, 5, 16, 12);
let dir: string;
let db: DatabaseSync;
let store: StatsStore;

/** `users` people send one message each, `daysAgo` days before `now`. */
const activity = (daysAgo: number, users: number): void => {
  for (let id = 1; id <= users; id++) {
    store.add(formatDate(addDays(now, -daysAgo)), id, InteractionType.Message);
  }
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "udbot-report-"));
  db = openDatabase(dir).db;
  store = new StatsStore(db);
});

afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true });
});

describe("dayReport", () => {
  it("compares a finished day with the average of the 7 before", () => {
    for (let i = 2; i <= 8; i++) activity(i, 2);
    activity(1, 3);
    const report = dayReport(store, addDays(now, -1), now);
    expect(report).toContain("Monday 15 Jun 2026");
    expect(report).toContain("👥 3 users  ▲ 50%");
    expect(report).toContain("✨ 1 new (average: 0)");
    expect(report).toContain("💬 3 messages  ▲ 50%");
    expect(report).toContain("▁▁▁▁▁▁▇");
  });

  it("does not compare the day in progress", () => {
    for (let i = 1; i <= 8; i++) activity(i, 2);
    activity(0, 1);
    const report = dayReport(store, now, now);
    expect(report).toContain("(so far)");
    expect(report).toContain("Users, previous 7 days: ▁▁▁▁▁▁▁");
    expect(report).not.toMatch(/[▲▼=]|Compared|average/);
  });

  it("does not compare without 7 days of history", () => {
    activity(2, 1);
    activity(1, 2);
    expect(dayReport(store, addDays(now, -1), now)).not.toMatch(/[▲▼]|Compared/);
  });
});

describe("periodReport", () => {
  it("compares complete days with the period before, without today", () => {
    for (let i = 8; i <= 14; i++) activity(i, 4);
    for (let i = 1; i <= 7; i++) activity(i, 2);
    activity(0, 50);
    const report = periodReport(store, "week", now);
    expect(report).toContain("👥 2 users  ▼ 50%");
    expect(report).toContain("💬 14 messages  ▼ 50%");
    expect(report).toContain("Average: 2 users a day");
  });

  it("says when there is not enough history", () => {
    activity(1, 2);
    const report = periodReport(store, "year", now);
    expect(report).toContain("Not enough data to compare");
    expect(report).toMatch(/Trend: ▁{11}▇/);
  });
});

describe("helpers", () => {
  it("formats changes", () => {
    expect(formatChange(3, 2)).toBe("  ▲ 50%");
    expect(formatChange(1, 2)).toBe("  ▼ 50%");
    expect(formatChange(2, 2)).toBe("  = 0%");
    expect(formatChange(2, 0)).toBe("");
  });

  it("draws sparklines", () => {
    expect(sparkline([34, 41, 33, 32, 25, 32, 42])).toBe("▅▇▃▃▁▃▇");
    expect(sparkline([5, 5])).toBe("▁▁");
  });

  it("averages groups", () => {
    expect(averages([1, 3, 5, 7, 9], 2)).toEqual([2, 7]);
  });
});
