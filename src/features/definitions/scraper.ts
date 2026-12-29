import { UdDefinition } from "./definition";
import { attr, findAll, findByClass, parseHtml, textOf, type Element } from "./html";
import { fetchUd, UdHttpError } from "./http";

const cleanUrl = "https://www.urbandictionary.com";
const defineUrl = `${cleanUrl}/define.php`;

function scrapeDefinition(element: Element): UdDefinition {
  const word = attr(element, "data-word") as string;
  const defid = attr(element, "data-defid");
  const permalink = `/define.php?term=${encodeURIComponent(word)}${defid ? `&defid=${defid}` : ""}`;
  const authorLinks = findAll(
    element,
    (e) => e.tagName === "a" && attr(e, "data-grow-track") === "ui.click_author",
  );
  const [gif] = findByClass(element, "gif").flatMap((e) => findAll(e, (i) => i.tagName === "img"));
  const def = {
    defid: defid ? Number(defid) : undefined,
    definition: textOf(findByClass(element, "meaning"), true),
    example: textOf(findByClass(element, "example"), true),
    permalink: `${cleanUrl}${permalink}`,
    author: textOf(authorLinks),
    word: textOf(findByClass(element, "word")),
    gif: gif && attr(gif, "src"),
  };

  return new UdDefinition(def);
}

function requestWeb(page?: number, term?: string): Promise<string> {
  const url = new URL(term != null ? defineUrl : cleanUrl);
  if (term != null) url.searchParams.set("term", term);
  if (page != null && page !== 1) url.searchParams.set("page", page.toString());
  return fetchUd("UD website", url);
}

const scrapeDefinitions = (page: ReturnType<typeof parseHtml>): UdDefinition[] =>
  findByClass(page, "definition").map(scrapeDefinition);

export async function getWotds(): Promise<UdDefinition[]> {
  return scrapeDefinitions(parseHtml(await requestWeb()));
}

export async function searchTerm(term: string): Promise<UdDefinition[]> {
  let html: string;
  try {
    html = await requestWeb(1, term);
  } catch (error) {
    if (error instanceof UdHttpError && error.status === 404) {
      return [];
    }
    throw error;
  }

  const firstPage = parseHtml(html);

  let pages = 1;
  for (const link of findAll(firstPage, (e) => e.tagName === "a")) {
    const m = attr(link, "href")?.match(/[?&]page=(\d+)/);
    if (m) pages = Math.max(pages, parseInt(m[1]));
  }

  const defs = scrapeDefinitions(firstPage);
  for (let page = 2; page <= pages && defs.length < 10; page++) {
    defs.push(...scrapeDefinitions(parseHtml(await requestWeb(page, term))));
  }

  return defs;
}
