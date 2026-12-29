import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const getById = vi.hoisted(() => vi.fn());
vi.mock("../definitions/api", () => ({ default: { getById } }));

import {
  addToQueue,
  countUndated,
  getCandidates,
  listQueue,
  removeFromQueue,
  setGif,
  setStatus,
} from "./queue";
import { saveSentChannelDef } from "./store";
import { getDatabase } from "../../database";
import type { UdDefinition } from "../definitions/definition";

const ids = (entries: { defId: number }[]): number[] => entries.map(({ defId }) => defId);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 30, 12), toFake: ["Date"] });
  getDatabase().db.exec("DELETE FROM wotd_queue; DELETE FROM sent_defs");
  getById.mockReset().mockImplementation(async (defId: number) => ({ defId, word: "R&amp;B" }));
});

afterEach(() => {
  vi.useRealTimers();
});

const word = "r&b";

describe("WOTD queue", () => {
  it("offers the word of the day first, then the undated in order, never other dates", async () => {
    const batch = [
      { defId: 9, word },
      { defId: 3, word },
      { defId: 5, word, date: "2026-12-31", gif: "https://example.com/a.gif" },
      { defId: 4, word, date: "2027-01-01" },
    ];
    expect(await addToQueue(batch)).toEqual([]);
    expect(getCandidates("2026-12-31")).toEqual([]);
    for (const { defId } of batch) setStatus(defId, "approved");

    expect(ids(getCandidates("2026-12-31"))).toEqual([5, 9, 3]);
    expect(getCandidates("2026-12-31")[0].gif).toBe("https://example.com/a.gif");
    expect(ids(getCandidates("2027-02-01"))).toEqual([9, 3]);
    expect(ids(listQueue())).toEqual([5, 4, 9, 3]);

    await saveSentChannelDef({ defId: 9, word } as UdDefinition);
    expect(ids(getCandidates("2027-02-01"))).toEqual([3]);
    expect(countUndated()).toBe(1);

    expect(removeFromQueue(3)).toBe(true);
    expect(removeFromQueue(3)).toBe(false);
    expect(countUndated()).toBe(0);
  });

  it("saves nothing if any word has a problem, and reports them all", async () => {
    await saveSentChannelDef({ defId: 1, word } as UdDefinition);
    expect(await addToQueue([{ defId: 2, word, date: "2027-01-06" }])).toEqual([]);
    setStatus(2, "approved");
    getById.mockImplementation(async (defId: number) => {
      if (defId === 6) return undefined;
      if (defId === 7) throw new Error("UD API error: 503");
      return { defId, word: defId === 8 ? "other" : "R&amp;B" };
    });

    const problems = await addToQueue([
      { defId: 1, word },
      { defId: 2, word },
      { defId: 3, word, date: "2026-12-29" },
      { defId: 4, word, date: "2027-01-06" },
      { defId: 5, word },
      { defId: 5, word },
      { defId: 6, word },
      { defId: 7, word },
      { defId: 8, word },
    ]);

    expect(problems).toEqual([
      "r&b (1): already sent",
      "r&b (2): already in the queue, approved",
      "r&b (3): 2026-12-29 has already passed",
      "r&b (4): 2027-01-06 already has an approved word",
      "r&b (5): repeated in the batch",
      "r&b (6): not found on UD",
      "r&b (7): could not be checked on UD: UD API error: 503",
      "r&b (8): UD has a different word, 'other'",
    ]);
    expect(ids(listQueue())).toEqual([2]);
  });

  it.each([
    { defId: 1, word, date: "2027-02-30" },
    { defId: 1, word, dates: "2027-02-14" },
    { defId: 1, word, gif: "http://example.com/a.gif" },
    { defId: "1", word },
  ])("rejects a malformed entry: %o", async (entry) => {
    expect(await addToQueue([entry])).toHaveLength(1);
    expect(getById).not.toHaveBeenCalled();
    expect(listQueue()).toEqual([]);
  });

  it("keeps one approved word per date, offering the others again if it is withdrawn", async () => {
    const date = "2027-02-14";
    await addToQueue([1, 2, 3].map((defId) => ({ defId, word, date })));
    const statuses = (): string[] => listQueue().map(({ status }) => status);

    setStatus(1, "rejected");
    expect(statuses()).toEqual(["rejected", "pending", "pending"]);
    expect(setStatus(2, "approved")).toBe(true);
    expect(setStatus(2, "approved")).toBe(false);
    expect(statuses()).toEqual(["rejected", "approved", "skipped"]);
    setGif(2, "file-id");
    expect(statuses()).toEqual(["rejected", "pending", "pending"]);
    setStatus(3, "approved");
    expect(statuses()).toEqual(["rejected", "skipped", "approved"]);
  });
});
