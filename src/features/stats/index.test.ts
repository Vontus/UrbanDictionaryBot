import { describe, it, expect, vi } from "vitest";
import { addStats, getDayReport, InteractionType, isPeriod } from ".";
import { StatsStore } from "./store";

describe("stats", () => {
  it("counts every interaction when several arrive at once", async () => {
    await Promise.all([
      addStats(1, InteractionType.Message),
      addStats(1, InteractionType.Message),
      addStats(2, InteractionType.ButtonClick),
    ]);
    const report = getDayReport(new Date());
    expect(report).toContain("👥 2 usuarios");
    expect(report).toContain("💬 2 mensajes");
    expect(report).toContain("🔘 1 clic");
  });

  it("rejects instead of throwing when a write fails", async () => {
    vi.spyOn(StatsStore.prototype, "add").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    await expect(addStats(1, InteractionType.Message)).rejects.toThrow("disk full");
  });

  it("recognizes periods", () => {
    expect(isPeriod("week")).toBe(true);
    expect(isPeriod("toString")).toBe(false);
  });
});
