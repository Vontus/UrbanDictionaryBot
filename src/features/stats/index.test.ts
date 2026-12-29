import { describe, it, expect, vi, beforeEach } from "vitest";
import { addStats, getStatsFrom, InteractionType } from ".";
import { readDay, writeDay } from "./store";
import type { IStatsData } from "./types";

vi.mock("./store", () => ({ readDay: vi.fn(), writeDay: vi.fn() }));

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 1));
let stored: IStatsData[];

beforeEach(() => {
  stored = [];
  vi.mocked(readDay).mockImplementation(async () => {
    await tick();
    return stored;
  });
  vi.mocked(writeDay).mockImplementation(async (_date, data) => {
    await tick();
    stored = data;
  });
});

describe("stats", () => {
  it("counts every interaction when several arrive at once", async () => {
    await Promise.all([
      addStats(1, InteractionType.Message),
      addStats(1, InteractionType.Message),
      addStats(2, InteractionType.ButtonClick),
    ]);
    expect(await getStatsFrom(new Date())).toEqual({
      messages: 2,
      "button-clicks": 1,
      "unique-users": 2,
    });
  });

  it("reports a failed write and keeps working", async () => {
    vi.mocked(writeDay).mockRejectedValueOnce(new Error("disk full"));
    const failed = addStats(1, InteractionType.Message);
    const next = addStats(2, InteractionType.Message);
    await expect(failed).rejects.toThrow("disk full");
    await next;
    expect(stored.map((s) => s.userId)).toEqual([2]);
  });
});
