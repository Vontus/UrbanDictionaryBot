import * as Fs from "fs";
import { UdDefinition } from "./definition";
import { truncateHtml } from "./formatter";
import { messageCharacterLimit } from "../../config";

const TRUNCATION_MARGIN = 100; // safety buffer + room for the "Read more" suffix

const definitionTemplate = readTemplate("definition");

export default {
  definition(data: Pick<UdDefinition, "permalink" | "word" | "author" | "formattedDefinition" | "formattedExample">): string {
    return render(data);
  },
};

export function buildDefinitionText(definition: UdDefinition, limit = messageCharacterLimit): string {
  const full = render(definition);
  if (full.length <= limit) return full;

  const readMore = ` <a href="${definition.permalink}">Read more</a>`;
  const shell = format(definitionTemplate, { ...definition, formattedDefinition: "", formattedExample: "" });
  const available = limit - shell.length - TRUNCATION_MARGIN;
  const half = Math.floor(available / 2);

  // Each field gets the space the other doesn't use, guaranteed at least half
  const definitionBudget = available - Math.min(definition.formattedExample.length, half);
  const exampleBudget    = available - Math.min(definition.formattedDefinition.length, half);

  return render({
    ...definition,
    formattedDefinition: truncateHtml(definition.formattedDefinition, definitionBudget, `...${readMore}`),
    formattedExample: truncateHtml(definition.formattedExample, exampleBudget, `...${readMore}`),
  });
}

/** Fills in the template, without the example section if there is no example. */
function render(data: Pick<UdDefinition, "formattedDefinition" | "formattedExample">): string {
  const hasExample = data.formattedExample.replace(/<[^>]*>/g, "").trim() !== "";
  const template = hasExample
    ? definitionTemplate
    : definitionTemplate.slice(0, definitionTemplate.indexOf("📌")).trimEnd();
  return format(template, data);
}

function readTemplate(name: string): string {
  return Fs.readFileSync(`./resources/templates/${name}.txt`, "utf8").toString();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function format(template: string, data: any): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(data[k] ?? ""));
}
