import { describe, it, expect } from "vitest";
import { parseStatsButton, statsKeyboard } from "./keyboard";

const now = new Date(2026, 11, 29, 13);
const layout = (...args: Parameters<typeof statsKeyboard>): string[][] =>
  statsKeyboard(...args).inline_keyboard.map((row) =>
    row.map((b) => `${b.text} = ${b.callback_data}`),
  );

describe("statsKeyboard", () => {
  it("does not offer tomorrow", () => {
    expect(layout(now, now)).toEqual([
      ["◀ 28 Dec = stats:2026-12-28"],
      ["· Today · = stats:today", "7 days = stats:week", "30 days = stats:month", "365 days = stats:year"],
    ]);
  });

  it("moves to the days before and after", () => {
    expect(layout(new Date(2026, 11, 1), now)).toEqual([
      ["◀ 30 Nov = stats:2026-11-30", "2 Dec ▶ = stats:2026-12-02"],
      ["Today = stats:today", "7 days = stats:week", "30 days = stats:month", "365 days = stats:year"],
    ]);
  });

  it("marks the current period", () => {
    const [days, views] = layout("week", now);
    expect(days).toEqual(["◀ 28 Dec = stats:2026-12-28"]);
    expect(views[1]).toBe("· 7 days · = stats:week");
  });
});

describe("parseStatsButton", () => {
  it("only accepts stats buttons", () => {
    expect(parseStatsButton("stats:week")).toBe("week");
    expect(parseStatsButton("ignore")).toBeNull();
    expect(parseStatsButton(undefined)).toBeNull();
  });
});
