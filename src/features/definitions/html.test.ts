import { describe, it, expect } from "vitest";
import { attr, findAll, findByClass, parseHtml, textOf } from "./html";

describe("html", () => {
  it("findByClass matches whole class names, in document order", () => {
    const doc = parseHtml(
      '<p id="1" class="big word"><b id="2" class="word"></b></p><p id="3" class="words"></p><p id="4" class="\n word"></p>',
    );

    expect(findByClass(doc, "word").map((e) => attr(e, "id"))).toEqual(["1", "2", "4"]);
  });

  it("findAll searches inside the element, not the element itself", () => {
    const [outer] = findByClass(parseHtml('<div class="a"><div>x</div></div>'), "a");

    expect(findAll(outer, (e) => e.tagName === "div")).toHaveLength(1);
  });

  it("attr returns undefined when the attribute is missing", () => {
    const [p] = findByClass(parseHtml('<p class="a"></p>'), "a");

    expect(attr(p, "id")).toBeUndefined();
  });

  it("textOf decodes entities and only marks links and line breaks when asked", () => {
    const elements = findByClass(
      parseHtml('<p class="a">x &amp; <a href="#"><b>y</b></a><!-- no --><br>z</p>'),
      "a",
    );

    expect(textOf(elements)).toBe("x & yz");
    expect(textOf(elements, true)).toBe("x & [y]\nz");
  });

  it("copes with deeply nested HTML", () => {
    const depth = 20000;
    const doc = parseHtml(`<div class="a">${"<div>".repeat(depth)}deep`);

    expect(textOf(findByClass(doc, "a"))).toBe("deep");
  });
});
