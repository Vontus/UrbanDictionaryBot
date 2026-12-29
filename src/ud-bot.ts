import { Cron } from "croner";

import UrbanApi from "./features/definitions/api";
import { buildDefinitionText } from "./features/definitions/templates";
import keyboards from "./features/definitions/keyboards";
import inlineResults from "./features/definitions/inline-results";
import formatter from "./features/definitions/formatter";
import encode from "./features/definitions/encoder";
import { UdDefinition } from "./features/definitions/definition";
import { isArabic } from "./util";
import logger from "./logger";
import { BotCommand } from "./bot-command";
import strings from "./strings";
import {
  addStats,
  getDayReport,
  getPeriodReport,
  InteractionType,
  getStatsView,
  parseStatsButton,
  statsKeyboard,
  yesterday,
} from "./features/stats";
import { formatDate } from "./features/stats/date";
import { nextPostDate } from "./features/channel";
import {
  handleReviewButton,
  handleReviewGif,
  handleReviewReply,
  startNews,
  startReview,
} from "./features/channel/review";
import { isReviewButton } from "./features/channel/review-button";
import { queueScreen } from "./features/channel/queue-report";
import { sendWord as sendChannelWord } from "./features/channel/sender";
import { getDatabase } from "./database";
import { UdApiNotAvailableError } from "./exceptions/UdApiNotAvailableError";
import {
  adminId,
  channelId,
  logChatId,
  statsPostTime,
} from "./config";
import { describeError } from "./shared/retry";
import { notifyLogChat, runSafely } from "./shared/telegram/safe";
import { TelegramClient } from "./shared/telegram/client";
import type { SendMessageOptions, EditMessageTextOptions } from "./shared/telegram/client";
import type { Message, Chat, CallbackQuery, InlineQuery, ChosenInlineResult } from "./shared/telegram/types";
import type { UpdateHandlers } from "./shared/telegram/router";

export class UdBot {
  constructor(private client: TelegramClient) {
    void runSafely(client, "Stats scheduling", () => this.schedulePostStats());
  }

  getHandlers(): UpdateHandlers {
    return {
      onMessage: (msg) => this.routeMessage(msg),
      onCallbackQuery: (query) => this.handleCallbackQuery(query),
      onInlineQuery: (query) => this.onInlineQuery(query),
      onChosenInlineResult: (result) => this.onChosenInlineResult(result),
    };
  }

  sendMessage(chatId: number | string, text: string, options?: SendMessageOptions): Promise<Message> {
    return this.client.sendMessage(chatId, text, options);
  }

  sendDocument(chatId: number | string, document: string): Promise<Message> {
    return this.client.sendDocument(chatId, document);
  }

  async schedulePostStats(): Promise<void> {
    if (logChatId != null && statsPostTime != null) {
      logger.log(`Scheduling posting stats at ${statsPostTime}`);
      const chatId = logChatId;
      new Cron(statsPostTime, () =>
        runSafely(this.client, "Stats post", () => this.postStats(chatId)),
      );
    }
  }

  /** Run at startup, so the first user does not wait for the import. */
  async openDatabase(): Promise<void> {
    const { skippedFiles } = getDatabase();
    if (skippedFiles.length > 0) {
      await notifyLogChat(this.client, `Unreadable files, not imported: ${skippedFiles.join(", ")}`);
    }
  }

  async onChosenInlineResult(chosenInlineResult: ChosenInlineResult): Promise<void> {
    await addStats(chosenInlineResult.from.id, InteractionType.InlineQuery);
  }

  async onInlineQuery(inlineQuery: InlineQuery): Promise<void> {
    try {
      if (inlineQuery.query == null || inlineQuery.query.length <= 0) {
        const randomResult = await UrbanApi.random();
        await this.client.answerInlineQuery(
          inlineQuery.id,
          inlineResults.getResults(randomResult),
          { cache_time: 0 },
        );
        return;
      }

      const definitions = await UrbanApi.defineTerm(inlineQuery.query);

      if (definitions == null || definitions.length <= 0) {
        await this.client.answerInlineQuery(inlineQuery.id, [], {
          switch_pm_text: strings.noResultsShort,
          switch_pm_parameter: "ignore",
        });
        return;
      }

      await this.client.answerInlineQuery(inlineQuery.id, inlineResults.getResults(definitions));
    } catch (error) {
      await this.handleError(error as Error);
      const text =
        error instanceof UdApiNotAvailableError
          ? strings.apiDownShort
          : strings.unexpectedErrorShort;

      await this.client.answerInlineQuery(inlineQuery.id, [], {
        switch_pm_text: text,
        switch_pm_parameter: "ignore",
      });
    }
  }

  async routeMessage(message: Message): Promise<void> {
    try {
      if (message.chat.id.toString() === logChatId) {
        await this.handleLogChat(message);
      }

      if (message.chat.type === "private") {
        await this.handlePrivateChat(message);
      } else if (message.left_chat_member != null) {
        await this.client.leaveChat(message.chat.id);
      }
    } catch (error) {
      await this.handleError(error as Error, message);
      const text =
        error instanceof UdApiNotAvailableError
          ? error.message
          : strings.unexpectedError;

      await this.client.sendMessage(message.chat.id, text);
    }
  }

  async handlePrivateChat(message: Message): Promise<void> {
    if (isAdmin(message.from?.id)) {
      if (await handleReviewGif(this.client, message)) return;
      if (await handleReviewReply(this.client, message)) return;
    }

    if (message.text == null) {
      return await this.sendHelp(message.chat);
    }

    const text: string = message.text;

    if (isArabic(text)) {
      return await this.sendArabicResponse(message.chat);
    }

    if (text[0] === "/") {
      return await this.handleCommand(new BotCommand(message));
    }

    await Promise.all([
      this.handleUdQuery(message.text, message.chat.id),
      addStats(message.chat.id, InteractionType.Message),
    ]);
  }

  async handleUdQuery(text: string, chatId: number): Promise<void> {
    const defs = await UrbanApi.defineTerm(text);

    if (defs == null || defs.length <= 0) {
      await this.client.sendMessage(chatId, formatPositional(strings.noResults, encode(text)), {
        parse_mode: "HTML",
      });
      return;
    }

    return await this.sendDefinition(chatId, defs, 0, text);
  }

  async handleLogChat(message: Message): Promise<void> {
    if (
      message.text?.startsWith("/") &&
      adminId != null &&
      message.from?.id.toString() === adminId
    ) {
      await this.handleAdminCommand(new BotCommand(message));
    }
  }

  async handleCallbackQuery(callbackQuery: CallbackQuery): Promise<void> {
    if (callbackQuery.message == null) {
      logger.error("No message received from callbackQuery");
      await this.client.answerCallbackQuery(callbackQuery.id);
      return;
    }

    if (callbackQuery.data === "ignore") {
      await this.client.answerCallbackQuery(callbackQuery.id);
      return;
    }

    const statsView = parseStatsButton(callbackQuery.data);
    if (statsView != null) {
      await this.handleStatsButton(callbackQuery, callbackQuery.message, statsView);
      return;
    }

    if (isReviewButton(callbackQuery.data)) {
      if (isAdmin(callbackQuery.from.id)) {
        try {
          await handleReviewButton(this.client, callbackQuery);
        } catch (error) {
          await this.handleError(error as Error);
          await this.client.sendMessage(
            callbackQuery.message.chat.id,
            "Something went wrong. Go on with /review or /news",
          );
        }
      } else {
        await this.client.answerCallbackQuery(callbackQuery.id, {
          text: strings.commands.stats.onlyAdmin,
        });
      }
      return;
    }

    let text;

    try {
      const buttonResponse = await keyboards.parseButtonClick(callbackQuery);
      logger.log(
        `button: position ${buttonResponse.position} on message ${callbackQuery.message.message_id}`,
      );
      const def = buttonResponse.definitions[buttonResponse.position];
      const inlineKeyboard = keyboards.buildFromDefinition(buttonResponse);

      const editMessOptions: EditMessageTextOptions = {
        chat_id: callbackQuery.message.chat.id,
        disable_web_page_preview: true,
        message_id: callbackQuery.message.message_id,
        parse_mode: "HTML",
        reply_markup: inlineKeyboard,
      };

      await Promise.all([
        this.client.editMessageText(this.buildDefinition(def), editMessOptions),
        addStats(callbackQuery.message.chat.id, InteractionType.ButtonClick),
      ]);
    } catch (error) {
      await this.handleError(error as Error);
      text =
        error instanceof UdApiNotAvailableError
          ? strings.apiDown
          : strings.unexpectedError;
    }
    await this.client.answerCallbackQuery(callbackQuery.id, { text });
  }

  buildDefinition(definition: UdDefinition): string {
    return buildDefinitionText(definition);
  }

  async sendDefinition(
    chatId: number | string,
    defs: UdDefinition[],
    pos: number,
    keyboardTerm?: string,
  ): Promise<void> {
    const msgOptions: SendMessageOptions = {
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: keyboards.buildFromDefinition(
        keyboardTerm
          ? { term: keyboardTerm, definitions: defs, position: 0 }
          : undefined,
      ),
    };
    await this.client.sendMessage(chatId, this.buildDefinition(defs[pos]), msgOptions);
  }

  async sendArabicResponse(chat: Chat): Promise<void> {
    await this.client.sendMessage(chat.id, strings.arabicResponse);
  }

  async sendHelp(chat: Chat): Promise<void> {
    await this.client.sendMessage(chat.id, strings.help);
  }

  async handleError(error: Error, message?: Message): Promise<void> {
    // As a second argument so the logger prints `error.cause` too.
    logger.error("Error:", error);
    await this.logToTelegram(
      describeError(error),
      message != null
        ? {
            text: message.text,
            chatId: message.chat.id,
            username: message.from?.username,
          }
        : null,
    );
  }

  async logToTelegram(message: string, moreInfo?: unknown): Promise<void> {
    let msg = message;
    if (moreInfo != null) {
      // Reporting an error must never become a new error.
      try {
        msg += "\n\n" + JSON.stringify(moreInfo);
      } catch (err) {
        logger.error("Could not serialize log details:", err);
      }
    }
    await notifyLogChat(this.client, msg);
  }

  async handleAdminCommand(command: BotCommand): Promise<void> {
    try {
      switch (command.label) {
        case "admin":
          await this.client.sendMessage(command.message.chat.id, strings.commands.admin, {
            parse_mode: "HTML",
          });
          break;
        case "stats":
          await this.handleStatsCommand(command);
          break;
        case "wotd":
          await this.handleWotdCommand(command);
          break;
        case "review":
          await this.handleReviewCommand(command, startReview);
          break;
        case "news":
          await this.handleReviewCommand(command, startNews);
          break;
        case "queue": {
          const { text, reply_markup } = queueScreen(nextPostDate(), false);
          await this.client.sendMessage(command.message.chat.id, text, {
            parse_mode: "HTML",
            reply_markup,
          });
          break;
        }
      }
    } catch (err) {
      await this.client.sendMessage(
        command.message.chat.id,
        `Error executing command:\n${JSON.stringify(err)}`,
      );
      throw err;
    }
  }

  async handleWotdCommand(command: BotCommand): Promise<void> {
    let chatId: string = command.message.chat.id.toString();
    let saveWord = false;
    if (command.args.length > 0) {
      if (command.args[0] === "ch" || command.args[0] === "channel") {
        saveWord = true;
        if (channelId != null) {
          chatId = channelId;
        } else {
          throw new Error("CHANNEL_ID is not defined");
        }
      } else {
        chatId = command.args[0];
      }
    }

    const date = saveWord ? formatDate(new Date()) : nextPostDate();
    await sendChannelWord(this.client, chatId, saveWord, date);
  }

  async handleReviewCommand(
    { message }: BotCommand,
    start: typeof startReview,
  ): Promise<void> {
    if (message.chat.type !== "private") {
      await this.client.sendMessage(message.chat.id, "Use that command in a private chat with me");
      return;
    }
    await start(this.client, message.chat.id);
  }

  async handleStatsCommand(command: BotCommand): Promise<void> {
    const { formats, wrongFormat } = strings.commands.stats;
    const arg = command.args[0] || "today";
    const chatId = command.message.chat.id;
    const view = getStatsView(arg);

    if (view == null) {
      await this.client.sendMessage(chatId, formatPositional(wrongFormat, arg, formats), {
        reply_markup: statsKeyboard(new Date()),
      });
      return;
    }

    await this.client.sendMessage(chatId, view.text, {
      parse_mode: "HTML",
      reply_markup: view.keyboard,
    });
  }

  /** Shows another view in the same message. Only for the admin, like `/stats`. */
  async handleStatsButton(
    query: CallbackQuery,
    message: { chat: Chat; message_id: number },
    viewName: string,
  ): Promise<void> {
    let text: string | undefined;
    if (adminId == null || query.from.id.toString() !== adminId) {
      text = strings.commands.stats.onlyAdmin;
    } else {
      try {
        const view = getStatsView(viewName);
        if (view != null) {
          await this.client.editMessageText(view.text, {
            chat_id: message.chat.id,
            message_id: message.message_id,
            parse_mode: "HTML",
            reply_markup: view.keyboard,
          });
        }
      } catch (error) {
        await this.handleError(error as Error);
        text = strings.unexpectedErrorShort;
      }
    }
    await this.client.answerCallbackQuery(query.id, { text });
  }

  /** Yesterday's stats, plus the finished week on Mondays. */
  async postStats(chatId: number | string): Promise<void> {
    await this.sendStats(chatId, getDayReport(yesterday()));
    if (new Date().getDay() === 1) {
      await this.sendStats(chatId, getPeriodReport("week"));
    }
  }

  async sendStats(chatId: number | string, report: string): Promise<void> {
    await this.client.sendMessage(chatId, report, { parse_mode: "HTML" });
  }

  async handleStartCommand(command: BotCommand): Promise<void> {
    if (command.args.length <= 0) {
      await this.client.sendMessage(command.message.chat.id, strings.commands.start.default);
      return;
    }

    if (command.args[0] === "ignore") {
      return;
    }

    const word = formatter.decompress(command.args[0]);

    if (!word) {
      await this.client.sendMessage(command.message.chat.id, strings.commands.start.badArgument);
      return;
    }

    const defs = await UrbanApi.defineTerm(word);
    await this.sendDefinition(command.message.chat.id, defs, 0, word);
  }

  async handleCommand(command: BotCommand): Promise<void> {
    switch (command.label) {
      case "start":
        await this.handleStartCommand(command);
        break;
      case "about":
        await this.client.sendMessage(
          command.message.chat.id,
          strings.commands.about,
          { parse_mode: "HTML", disable_web_page_preview: true },
        );
        break;
      case "random":
        await this.sendDefinition(command.message.chat.id, await UrbanApi.random(), 0);
        break;
      case "help":
        await this.sendHelp(command.message.chat);
        break;
      default:
        if (adminId != null && command.message.from?.id.toString() === adminId) {
          await this.handleAdminCommand(command);
        } else {
          await this.sendHelp(command.message.chat);
        }
        break;
    }
  }
}

function formatPositional(template: string, ...args: unknown[]): string {
  return template.replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)] ?? ""));
}

function isAdmin(userId: number | undefined): boolean {
  return adminId != null && userId?.toString() === adminId;
}
