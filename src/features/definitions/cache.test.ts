import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DefinitionCache, MAX_ENTRIES, TTL_MS } from "./cache";
import type { UdDefinition } from "./definition";

const defs = [{ defId: 1 }] as UdDefinition[];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("DefinitionCache", () => {
  it("ignores case", () => {
    const cache = new DefinitionCache();
    cache.set("Yeet", defs);
    expect(cache.get("yEET")).toBe(defs);
  });

  it("expires entries, even if they are being used", () => {
    const cache = new DefinitionCache();
    cache.set("yeet", defs);
    vi.advanceTimersByTime(TTL_MS - 1);
    expect(cache.get("yeet")).toBe(defs);
    vi.advanceTimersByTime(1);
    expect(cache.get("yeet")).toBeUndefined();
  });

  it("drops the least recently used entry when full", () => {
    const cache = new DefinitionCache();
    for (let i = 0; i < MAX_ENTRIES; i++) cache.set(`word${i}`, defs);
    cache.get("word0");
    cache.set("new", defs);
    expect(cache.get("word0")).toBe(defs);
    expect(cache.get("word1")).toBeUndefined();
    expect(cache.get("word2")).toBe(defs);
    expect(cache.get("new")).toBe(defs);
  });
});
