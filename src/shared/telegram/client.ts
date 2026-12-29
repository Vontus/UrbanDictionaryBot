import type { Message, InlineKeyboardMarkup, InlineQueryResult } from "./types";
import logger from "../../logger";
import { isConnectError, isTransientError, withRetry } from "../retry";

export const REQUEST_TIMEOUT_MS = 30000;
export const REQUEST_ATTEMPTS = 3;
const RETRY_DELAY_MS = 500;

// Repeating these has no visible effect, so they can be retried even when
// Telegram may already have processed the first request. Anything that sends a
// message is left out, since repeating it could post a duplicate.
const REPEATABLE_METHODS = new Set([
  "editMessageText",
  "answerInlineQuery",
  "answerCallbackQuery",
  "deleteMessages",
]);

// Our own timeout is not retried: the user has already waited long enough.
const canRetry = (method: string, error: unknown): boolean =>
  isConnectError(error) ||
  (REPEATABLE_METHODS.has(method) &&
    isTransientError(error) &&
    (error as Error).name !== "TimeoutError");

export interface SendMessageOptions {
  parse_mode?: "HTML" | "Markdown" | "MarkdownV2";
  disable_web_page_preview?: boolean;
  reply_markup?: InlineKeyboardMarkup;
}

export interface EditMessageTextOptions {
  chat_id?: number | string;
  message_id?: number;
  parse_mode?: "HTML" | "Markdown" | "MarkdownV2";
  disable_web_page_preview?: boolean;
  reply_markup?: InlineKeyboardMarkup;
}

export interface AnswerInlineQueryOptions {
  cache_time?: number;
  switch_pm_text?: string;
  switch_pm_parameter?: string;
}

export class TelegramClient {
  constructor(private token: string) {}

  private call<T>(method: string, body: Record<string, unknown>): Promise<T> {
    return withRetry(method, () => this.request<T>(method, body), {
      maxAttempts: REQUEST_ATTEMPTS,
      baseDelayMs: RETRY_DELAY_MS,
      shouldRetry: (error) => canRetry(method, error),
    });
  }

  private async request<T>(method: string, body: Record<string, unknown>): Promise<T> {
    const res = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const data = (await res.json()) as { ok: boolean; result: T; description?: string };
    // The message already looks as requested: the user tapped a button twice, or
    // an earlier attempt applied the edit but its response got lost.
    if (!data.ok && data.description?.includes("message is not modified")) {
      logger.debug(`${method}: message was already up to date`);
      return true as T;
    }
    if (!data.ok) throw new Error(`Telegram API error on ${method}: ${data.description}`);
    return data.result;
  }

  sendMessage(chatId: number | string, text: string, options?: SendMessageOptions): Promise<Message> {
    return this.call("sendMessage", { chat_id: chatId, text, ...options });
  }

  editMessageText(text: string, options: EditMessageTextOptions): Promise<Message | boolean> {
    return this.call("editMessageText", { text, ...options });
  }

  answerInlineQuery(inlineQueryId: string, results: InlineQueryResult[], options?: AnswerInlineQueryOptions): Promise<boolean> {
    return this.call("answerInlineQuery", { inline_query_id: inlineQueryId, results, ...options });
  }

  answerCallbackQuery(callbackQueryId: string, options?: { text?: string }): Promise<boolean> {
    return this.call("answerCallbackQuery", { callback_query_id: callbackQueryId, ...options });
  }

  sendDocument(chatId: number | string, document: string): Promise<Message> {
    return this.call("sendDocument", { chat_id: chatId, document });
  }

  /** Skips the messages that no longer exist. */
  deleteMessages(chatId: number | string, messageIds: number[]): Promise<boolean> {
    return this.call("deleteMessages", { chat_id: chatId, message_ids: messageIds });
  }

  leaveChat(chatId: number | string): Promise<boolean> {
    return this.call("leaveChat", { chat_id: chatId });
  }
}
