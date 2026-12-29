import { describe, it, expect, vi, afterEach } from "vitest";
import { getWotds, searchTerm } from "./scraper";
import { UdHttpError } from "./http";

function definitionHtml(id: number, word: string): string {
  return `
    <div class="definition" data-word="${word}" data-defid="${id}">
      <h2><a class="word" href="/define.php?term=${word}">${word}</a></h2>
      <div class="meaning">A <a href="/define.php?term=thing">thing</a> &amp; more<br>second line</div>
      <div class="example">Use <a href="/define.php?term=it">it</a> daily</div>
      <a data-grow-track="ui.click_author" href="/author.php">someone</a>
      <div class="gif"><img src="https://example.com/${id}.gif"></div>
    </div>`;
}

function mockPages(...pages: string[]) {
  const fetchMock = vi.fn();
  for (const page of pages) {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      text: async () => `<html><body>${page}</body></html>`,
    });
  }
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("scraper", () => {
  it("getWotds parses every field of each definition", async () => {
    mockPages(definitionHtml(1, "foo") + definitionHtml(2, "bar"));

    const defs = await getWotds();

    expect(defs.map((d) => d.defId)).toEqual([1, 2]);
    expect(defs[0]).toMatchObject({
      word: "foo",
      definition: "A [thing] &amp; more\nsecond line",
      example: "Use [it] daily",
      author: "someone",
      gif: "https://example.com/1.gif",
    });
    expect(defs[0].permalink).toContain("term=foo");
    expect(defs[0].permalink).toContain("defid=1");
  });

  it("searchTerm follows pagination", async () => {
    const fetchMock = mockPages(
      definitionHtml(1, "foo") + '<a href="/define.php?term=foo&page=2">2</a>',
      definitionHtml(2, "foo"),
    );

    const defs = await searchTerm("foo");

    expect(defs.map((d) => d.defId)).toEqual([1, 2]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain("page=2");
  });

  it("searchTerm returns an empty list when the website responds with 404", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(`<html><body>${definitionHtml(99, "unrelated")}</body></html>`, {
          status: 404,
        }),
      ),
    );

    expect(await searchTerm("nope")).toEqual([]);
  });

  it("searchTerm rethrows non-404 HTTP errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(new Response("Forbidden", { status: 403 })),
    );

    await expect(searchTerm("foo")).rejects.toThrow(UdHttpError);
  });
});
