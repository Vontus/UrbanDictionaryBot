import encode from "./encoder";
import formatter from "./formatter";

const wordLinkRegex = /\[([^[\]]+)\]/g;

export class UdDefinition {
  defId: number;
  definition: string;
  formattedDefinition: string;
  permalink: string;
  author: string;
  word: string;
  example: string;
  formattedExample: string;
  gif: string | undefined;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  constructor(jsonObject: any) {
    this.defId = jsonObject.defid;
    this.definition = tidyLineBreaks(encode(jsonObject.definition));
    this.permalink = encode(jsonObject.permalink);
    this.author = encode(jsonObject.author ?? "");
    this.word = encode(jsonObject.word);
    this.example = tidyLineBreaks(encode(jsonObject.example));
    this.gif = jsonObject.gif;

    this.formattedDefinition = this.stripBrackets(this.definition);
    this.formattedExample = formatter.italic(this.stripBrackets(this.example));
  }

  stripBrackets(text: string): string {
    return text.replace(wordLinkRegex, (match) => match.slice(1, -1));
  }
}

/** Without line breaks at the ends, and with at most one blank line in a row inside. */
function tidyLineBreaks(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\n(?:[^\S\n]*\n){2,}/g, "\n\n")
    .trim();
}
