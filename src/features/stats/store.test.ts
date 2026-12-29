import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { StatsStore } from "./store";
import { InteractionType } from "./types";

let dir: string;
let store: StatsStore | undefined;

const open = (): StatsStore => (store = new StatsStore(dir));
const legacy = (name: string, text: string): void => {
  fs.mkdirSync(path.join(dir, "stats"), { recursive: true });
  fs.writeFileSync(path.join(dir, "stats", name), text);
};
const user = (userId: number, amount: number): unknown => ({
  userId,
  interactions: [{ interactionType: InteractionType.Message, amount }],
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "udbot-stats-"));
});

afterEach(() => {
  store?.close();
  store = undefined;
  fs.rmSync(dir, { recursive: true });
});

describe("StatsStore", () => {
  it("adds up interactions and counts each user once", () => {
    const s = open();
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
    const s = open();
    expect(s.firstDate()).toBeNull();
    expect(s.totals("2026-01-01", "2026-01-01")).toEqual({
      users: 0,
      newUsers: 0,
      messages: 0,
      buttonClicks: 0,
      inlineQueries: 0,
    });
  });

  it("imports the legacy files only once and leaves them untouched", () => {
    const text = JSON.stringify([user(1, 3), user(6255651392, 2)], null, 2);
    legacy("2026-01-01.json", text);
    open().add("2026-01-01", 1, InteractionType.Message);
    store?.close();
    expect(open().totals("2026-01-01", "2026-01-01")).toMatchObject({ users: 2, messages: 6 });
    expect(fs.readFileSync(path.join(dir, "stats", "2026-01-01.json"), "utf8")).toBe(text);
  });

  it("recovers files with leftovers at the end and reports unreadable ones", () => {
    legacy("2026-01-01.json", JSON.stringify([user(1, 3)], null, 2) + "]");
    legacy("2026-01-02.json", "[{");
    const s = open();
    expect(s.totals("2026-01-01", "2026-01-02").messages).toBe(3);
    expect(s.skippedFiles).toEqual(["2026-01-02.json"]);
  });

  it("starts the import again if it failed halfway", () => {
    legacy("2026-01-01.json", JSON.stringify([user(1, 3)]));
    legacy("2026-01-02.json", JSON.stringify([{ userId: null, interactions: [{}] }]));
    expect(open).toThrow();
    legacy("2026-01-02.json", JSON.stringify([user(1, 1)]));
    expect(open().totals("2026-01-01", "2026-01-02").messages).toBe(4);
  });
});
