import { z } from "zod";
import logger from "../../logger";

// Missing or null text becomes an empty string.
const optionalText = z
  .string()
  .nullish()
  .transform((text) => text ?? "");

// Schema for a single definition item as returned by the Urban Dictionary
// REST API (https://api.urbandictionary.com/v0/ — endpoints `define` / `random`).
//
// It is intentionally tolerant: only the fields consumed by `UdDefinition` are
// described, missing or null optional fields fall back to empty strings, and unknown
// extra fields are ignored. This lets the bot keep working if the API adds or
// omits fields, while still rejecting structurally broken payloads.
export const udApiDefinitionSchema = z.object({
  defid: z.number(),
  word: z.string(),
  definition: z.string(),
  example: optionalText,
  permalink: optionalText,
  author: optionalText,
  // `gif` is not part of the REST API response (it only comes from the
  // scraper), but it is kept here as optional so the same shape can be reused.
  gif: z.string().optional(),
});

// Invalid items are dropped so that one bad definition doesn't discard the rest.
// If every item is invalid the response is rejected, since returning an empty
// list would look like the term has no definitions.
export const udApiResponseSchema = z.object({
  list: z
    .array(z.unknown())
    .default([])
    .transform((items, ctx) => {
      const valid: UdApiDefinition[] = [];
      for (const item of items) {
        const parsed = udApiDefinitionSchema.safeParse(item);
        if (parsed.success) valid.push(parsed.data);
      }
      const dropped = items.length - valid.length;
      if (dropped > 0) {
        logger.log(
          `dropped ${dropped} of ${items.length} invalid definitions from the UD API`,
        );
      }
      if (items.length > 0 && valid.length === 0) {
        ctx.addIssue({
          code: "custom",
          message: "no valid definitions in the list",
        });
        return z.NEVER;
      }
      return valid;
    }),
});

export type UdApiDefinition = z.infer<typeof udApiDefinitionSchema>;
export type UdApiResponse = z.infer<typeof udApiResponseSchema>;
