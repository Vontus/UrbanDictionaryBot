import { describe, it, expect, vi, afterEach } from "vitest";
import UrbanApi from "./api";

const respond = (status: number, body: unknown): void => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body), { status }));
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getById", () => {
  it("returns the requested definition only", async () => {
    respond(200, { list: [{ defid: 7, word: "yeet", definition: "to throw" }] });
    expect(await UrbanApi.getById(7)).toMatchObject({ defId: 7, word: "yeet" });
    expect(await UrbanApi.getById(8)).toBeUndefined();
  });

  it("tells a deleted definition from other errors", async () => {
    respond(404, { error: "Definition not found" });
    expect(await UrbanApi.getById(7)).toBeUndefined();
    respond(403, {});
    await expect(UrbanApi.getById(7)).rejects.toThrow("403");
  });
});
