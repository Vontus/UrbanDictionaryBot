import { describe, it, expect } from "vitest";
import { getFirstUnsentDef, saveSentChannelDef } from "./store";
import { getDatabase } from "../../database";
import type { UdDefinition } from "../definitions/definition";

const def = (defId: number): UdDefinition => ({ defId, word: `word ${defId}` }) as UdDefinition;

describe("sent definitions", () => {
  it("never repeats one, however many were sent since", async () => {
    for (let id = 1; id <= 30; id++) await saveSentChannelDef(def(id));
    expect(await getFirstUnsentDef([def(1), def(30), def(31), def(32)])).toEqual(def(31));
    expect(await getFirstUnsentDef([def(1)])).toBeUndefined();
  });

  it("keeps the word and the first date when saved twice", async () => {
    const read = (): unknown =>
      getDatabase().db.prepare("SELECT word, sent_at FROM sent_defs WHERE def_id = 50").get();
    await saveSentChannelDef(def(50));
    const first = read();
    expect(first).toMatchObject({ word: "word 50", sent_at: expect.stringMatching(/^\d{4}-.*Z$/) });
    await saveSentChannelDef(def(50));
    expect(read()).toEqual(first);
  });
});
