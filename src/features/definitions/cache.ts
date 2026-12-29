import { UdDefinition } from "./definition";

export const MAX_ENTRIES = 500;
export const TTL_MS = 24 * 60 * 60 * 1000;

interface Entry {
  definitions: UdDefinition[];
  expiresAt: number;
}

/** Keeps the most recently used terms, each for up to a day. */
export class DefinitionCache {
  // A Map iterates in insertion order, so the first key is the least recently used.
  private cache = new Map<string, Entry>();

  get(word: string): UdDefinition[] | undefined {
    const key = word.toLowerCase();
    const entry = this.cache.get(key);
    if (entry == null) return undefined;
    this.cache.delete(key);
    if (entry.expiresAt <= Date.now()) return undefined;
    this.cache.set(key, entry);
    return entry.definitions;
  }

  set(word: string, definitions: UdDefinition[]): void {
    const key = word.toLowerCase();
    this.cache.delete(key);
    this.cache.set(key, { definitions, expiresAt: Date.now() + TTL_MS });
    if (this.cache.size > MAX_ENTRIES) {
      this.cache.delete(this.cache.keys().next().value as string);
    }
  }
}
