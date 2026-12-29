import { getWotds } from "../definitions/scraper";
import { isUdOutage } from "../definitions/http";
import { getFirstUnsentDef, saveSentChannelDefId } from "./store";
import templates from "../definitions/templates";
import logger from "../../logger";
import { logChatId } from "../../config";
import { describeError, withRetry } from "../../shared/retry";
import { notifyLogChat } from "../../shared/telegram/safe";
import type { TelegramClient } from "../../shared/telegram/client";

/**
 * Sends the first unsent WOTD to `chatId`. Rejects if the message could not be
 * sent, so callers must handle the error.
 *
 * Retrying may occasionally post a duplicate: a connection can drop after
 * Telegram has processed the message. Accepted in exchange for not losing posts.
 */
export async function sendWord(
  client: TelegramClient,
  chatId: string,
  saveWotd: boolean,
): Promise<void> {
  logger.info("Retrieving current WOTD...");

  const scrapedDefinitions = await withRetry("WOTD scrape", getWotds, { shouldRetry: isUdOutage });
  const defToSend = await getFirstUnsentDef(scrapedDefinitions);

  if (defToSend === undefined) {
    logger.info("No unsent WOTD found");
    if (logChatId != null) {
      const chat = logChatId;
      await withRetry("WOTD notice", () => client.sendMessage(chat, "No unsent WOTD found"));
    }
    return;
  }

  const text = templates.definition(defToSend) + "\n\n#WordOfTheDay";
  const msgOpts = { parse_mode: "HTML" as const, disable_web_page_preview: true };

  logger.info(`sending wotd '${defToSend.word}' to ${chatId}`);
  await withRetry("WOTD message", () => client.sendMessage(chatId, text, msgOpts));

  // Only mark the word as sent once Telegram has confirmed the message.
  if (saveWotd) {
    await saveSentChannelDefId(defToSend.defId);
  }

  const { gif } = defToSend;
  if (gif !== undefined) {
    // The word is already published, so a GIF failure is reported, not thrown.
    try {
      await withRetry("WOTD GIF", () => client.sendDocument(chatId, gif));
    } catch (error) {
      logger.error("WOTD GIF failed:", error);
      await notifyLogChat(
        client,
        `WOTD GIF for '${defToSend.word}' failed: ${describeError(error)}`,
      );
    }
  }
}
