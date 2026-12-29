import { describe, it, expect } from "vitest";
import { UdDefinition } from "./definition";
import templates from "./templates";

const make = (definition: string, example = "example"): UdDefinition =>
  new UdDefinition({ defid: 1, word: "word", author: "author", permalink: "https://example.com", definition, example });

describe("line breaks", () => {
  it("removes the ones around the definition and the example", () => {
    const def = make("\r\nThe [week].\r\n\r\n", "\n It [is].\r\n\r\n");
    expect(def.formattedDefinition).toBe("The week.");
    expect(def.formattedExample).toBe("<i>It is.</i>");
  });

  it("leaves at most one blank line in a row", () => {
    expect(make("a\r\n\r\n\r\n\r\nb\n \n\t\nc").formattedDefinition).toBe("a\n\nb\n\nc");
  });

  it("keeps lists, paragraphs and indentation", () => {
    expect(make("1. a\r\n2. b\r\n\r\n  c").formattedDefinition).toBe("1. a\n2. b\n\n  c");
  });

  it("leaves out an example with only line breaks", () => {
    expect(templates.definition(make("a", "\r\n\r\n"))).toMatch(/a$/);
  });
});
