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
      ["◀ 28 dic = stats:2026-12-28"],
      ["· Hoy · = stats:today", "7 días = stats:week", "30 días = stats:month", "365 días = stats:year"],
    ]);
  });

  it("moves to the days before and after", () => {
    expect(layout(new Date(2026, 11, 1), now)).toEqual([
      ["◀ 30 nov = stats:2026-11-30", "2 dic ▶ = stats:2026-12-02"],
      ["Hoy = stats:today", "7 días = stats:week", "30 días = stats:month", "365 días = stats:year"],
    ]);
  });

  it("marks the current period", () => {
    const [days, views] = layout("week", now);
    expect(days).toEqual(["◀ 28 dic = stats:2026-12-28"]);
    expect(views[1]).toBe("· 7 días · = stats:week");
  });
});

describe("parseStatsButton", () => {
  it("only accepts stats buttons", () => {
    expect(parseStatsButton("stats:week")).toBe("week");
    expect(parseStatsButton("ignore")).toBeNull();
    expect(parseStatsButton(undefined)).toBeNull();
  });
});
