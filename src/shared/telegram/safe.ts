import logger from "../../logger";
import { logChatId } from "../../config";
import { describeError } from "../retry";
import type { TelegramClient } from "./client";

/**
 * Best-effort message to the log chat. Never rejects: if Telegram is down it
 * falls back to the local logger. See issue #56.
 */
export async function notifyLogChat(client: TelegramClient, message: string): Promise<void> {
  if (logChatId == null) return;
  try {
    await client.sendMessage(logChatId, message);
  } catch (err) {
    logger.error("Failed to log to Telegram:", err);
    logger.error("Original message:", message);
  }
}

/**
 * Runs a background task that nobody awaits (cron jobs, startup). Never
 * rejects: failures are logged locally and reported to the log chat.
 */
export async function runSafely(
  client: TelegramClient,
  name: string,
  task: () => Promise<void>,
): Promise<void> {
  try {
    await task();
  } catch (error) {
    logger.error(`${name} failed:`, error);
    await notifyLogChat(client, `${name} failed: ${describeError(error)}`);
  }
}
