import { getWotds } from "../definitions/scraper";
import { isUdOutage } from "../definitions/http";
import UrbanApi from "../definitions/api";
import { UdDefinition } from "../definitions/definition";
import { getShortestUnsentDef, saveSentChannelDef } from "./store";
import { getCandidates, QueuedWotd, removeFromQueue } from "./queue";
import { votesLabel } from "./labels";
import templates from "../definitions/templates";
import logger from "../../logger";
import { logChatId } from "../../config";
import { describeError, withRetry } from "../../shared/retry";
import { notifyLogChat } from "../../shared/telegram/safe";
import type { TelegramClient } from "../../shared/telegram/client";
import type { Message } from "../../shared/telegram/types";

/** With fewer upvotes, a definition is posted without its votes. */
const MIN_UPVOTES = 100;

/**
 * Sends the WOTD for `date` (YYYY-MM-DD) to `chatId`. Rejects if the message
 * could not be sent, so callers must handle the error.
 *
 * Retrying may occasionally post a duplicate: a connection can drop after
 * Telegram has processed the message. Accepted in exchange for not losing posts.
 */
export async function sendWord(
  client: TelegramClient,
  chatId: string,
  saveWotd: boolean,
  date: string,
): Promise<void> {
  logger.info(`Retrieving WOTD for ${date}...`);

  const queued = await getQueuedDef(client, date);
  const defToSend = queued?.def ?? (await getScrapedDef());

  if (defToSend === undefined) {
    logger.info("No unsent WOTD found");
    if (logChatId != null) {
      const chat = logChatId;
      await withRetry("WOTD notice", () => client.sendMessage(chat, "No unsent WOTD found"));
    }
    return;
  }

  logger.info(`sending wotd '${defToSend.word}' to ${chatId}`);
  await withRetry("WOTD message", () => sendWordText(client, chatId, defToSend, queued?.entry));

  // Only mark the word as sent once Telegram has confirmed the message.
  if (saveWotd) {
    await saveSentChannelDef(defToSend);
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

/** Sends the text of a word, as it looks in the channel. */
export function sendWordText(
  client: TelegramClient,
  chatId: number | string,
  def: UdDefinition,
  entry?: QueuedWotd,
): Promise<Message> {
  const votes = (entry?.upvotes ?? 0) >= MIN_UPVOTES ? `${votesLabel(entry)}\n\n` : "";
  const text = `${templates.definition(def)}\n\n${votes}#WordOfTheDay`;
  return client.sendMessage(chatId, text, { parse_mode: "HTML", disable_web_page_preview: true });
}

async function getScrapedDef(): Promise<UdDefinition | undefined> {
  const defs = await withRetry("WOTD scrape", getWotds, { shouldRetry: isUdOutage });
  return getShortestUnsentDef(defs);
}

/** The next queued definition, or undefined if there is none or the API is down. */
async function getQueuedDef(
  client: TelegramClient,
  date: string,
): Promise<{ def: UdDefinition; entry: QueuedWotd } | undefined> {
  for (const entry of getCandidates(date)) {
    const { defId, word, gif } = entry;
    let def: UdDefinition | undefined;
    try {
      def = await withRetry("Queued WOTD", () => UrbanApi.getById(defId), {
        shouldRetry: isUdOutage,
      });
    } catch (error) {
      logger.error("Queued WOTD failed:", error);
      await notifyLogChat(
        client,
        `Could not get queued WOTD '${word}', using the website instead: ${describeError(error)}`,
      );
      return undefined;
    }
    if (def !== undefined) {
      def.gif = gif ?? undefined;
      return { def, entry };
    }
    removeFromQueue(defId);
    await notifyLogChat(client, `Queued WOTD '${word}' (${defId}) was deleted from UD, skipping it`);
  }
  return undefined;
}
