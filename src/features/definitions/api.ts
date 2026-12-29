import { UdDefinition } from "./definition";
import { DefinitionCache } from "./cache";
import { fetchUd, UdHttpError } from "./http";
import { searchTerm } from "./scraper";
import { udApiResponseSchema } from "./ud-api-schema";
import { UdApiNotAvailableError } from "../../exceptions/UdApiNotAvailableError";
import logger from "../../logger";
import { describeError } from "../../shared/retry";

const urbanUrl = "https://api.urbandictionary.com/v0/";
const cache = new DefinitionCache();

export default {
  async defineTerm(term: string): Promise<UdDefinition[]> {
    const cached = cache.get(term);
    if (cached != null) {
      logger.log(`serving "${term}" from cache...`);
      return cached;
    }

    logger.log(`asking ud for "${term}"...`);
    let definitions: UdDefinition[];
    try {
      definitions = await udRequest("define", { term });
    } catch (apiError) {
      logger.warn("UD API failed, trying the website: %s", describeError(apiError));
      try {
        definitions = await searchTerm(term);
      } catch (webError) {
        logger.error("apiError", apiError);
        logger.error("webError", webError);
        throw new UdApiNotAvailableError();
      }
    }
    if (definitions.length > 0) {
      cache.set(term, definitions);
    }
    return definitions;
  },

  /** The definition with that number, or undefined if it no longer exists. */
  async getById(defId: number): Promise<UdDefinition | undefined> {
    try {
      const definitions = await udRequest("define", { defid: String(defId) });
      return definitions.find((def) => def.defId === defId);
    } catch (error) {
      if (error instanceof UdHttpError && error.status === 404) return undefined;
      throw error;
    }
  },

  async random(): Promise<UdDefinition[]> {
    return udRequest("random");
  },
};

async function udRequest(method: string, params?: Record<string, string>): Promise<UdDefinition[]> {
  const url = new URL(urbanUrl + method);
  if (params != null) {
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  }
  const parsed = udApiResponseSchema.safeParse(JSON.parse(await fetchUd("UD API", url)));
  if (!parsed.success) {
    throw new Error(`UD API returned invalid data: ${parsed.error.message}`);
  }
  return parsed.data.list.map((item) => new UdDefinition(item));
}
