import { describe, it, expect, vi, beforeEach } from "vitest";

// logToTelegram must be best-effort: a Telegram outage while *reporting* an
// error (or logging "Bot started") must never throw, or it would surface as an
// unhandled rejection and crash-loop the process. See issue #56.
const cron = vi.hoisted(() => ({ job: undefined as undefined | (() => Promise<void>) }));
vi.mock("croner", () => ({
  Cron: class {
    constructor(_time: string, job: () => Promise<void>) {
      cron.job = job;
    }
  },
}));
vi.mock("./config", async () => {
  const actual = await vi.importActual<typeof import("./config")>("./config");
  return { ...actual, logChatId: "12345", adminId: "99", statsPostTime: "stats-time" };
});

import { UdBot } from "./ud-bot";
import { BotCommand } from "./bot-command";
import type { CallbackQuery, Message } from "./shared/telegram/types";
import type { TelegramClient } from "./shared/telegram/client";

describe("UdBot error logging resilience", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const makeBot = (sendMessage: TelegramClient["sendMessage"]): UdBot => {
    const client = { sendMessage } as unknown as TelegramClient;
    return new UdBot(client);
  };

  it("logToTelegram does not throw when Telegram is down", async () => {
    const sendMessage = vi
      .fn()
      .mockRejectedValue(new Error("Telegram API error on sendMessage: Bad Gateway"));
    const bot = makeBot(sendMessage as unknown as TelegramClient["sendMessage"]);

    await expect(bot.logToTelegram("Bot started")).resolves.toBeUndefined();
    expect(sendMessage).toHaveBeenCalledWith("12345", "Bot started");
  });

  it("handleError does not throw when Telegram is down", async () => {
    const sendMessage = vi
      .fn()
      .mockRejectedValue(new Error("Telegram API error on sendMessage: Gateway Timeout"));
    const bot = makeBot(sendMessage as unknown as TelegramClient["sendMessage"]);

    await expect(
      bot.handleError(new Error("getUpdates failed: Bad Gateway")),
    ).resolves.toBeUndefined();
  });

  it("logToTelegram sends through the client when Telegram is up", async () => {
    const sendMessage = vi.fn().mockResolvedValue({});
    const bot = makeBot(sendMessage as unknown as TelegramClient["sendMessage"]);

    await bot.logToTelegram("hello", { foo: "bar" });

    expect(sendMessage).toHaveBeenCalledWith(
      "12345",
      'hello\n\n{"foo":"bar"}',
    );
  });

  it("the stats cron does not reject when Telegram is down", async () => {
    const sendMessage = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    makeBot(sendMessage as unknown as TelegramClient["sendMessage"]);

    await expect(cron.job?.()).resolves.toBeUndefined();
    expect(sendMessage).toHaveBeenLastCalledWith("12345", "Stats post failed: fetch failed");
  });

  it.each([
    ["Monday", new Date(2026, 5, 15), 2],
    ["Tuesday", new Date(2026, 5, 16), 1],
  ])("the stats cron run on a %s sends the right reports", async (_day, date, messages) => {
    vi.useFakeTimers({ now: date });
    try {
      const sendMessage = vi.fn().mockResolvedValue({});
      makeBot(sendMessage as unknown as TelegramClient["sendMessage"]);
      await cron.job?.();
      expect(sendMessage).toHaveBeenCalledTimes(messages);
      for (const [, , options] of sendMessage.mock.calls) {
        expect(options).not.toHaveProperty("reply_markup");
      }
      if (messages === 2) expect(sendMessage.mock.calls[1][1]).toContain("Last 7 days");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["/stats month", "Last 30 days"],
    ["/stats 2026-06-15", "Monday 15 Jun 2026"],
    ["/stats nope", "doesn’t fit the format"],
  ])("answers %s", async (text, expected) => {
    const sendMessage = vi.fn().mockResolvedValue({});
    const bot = makeBot(sendMessage as unknown as TelegramClient["sendMessage"]);
    await bot.handleStatsCommand(new BotCommand({ text, chat: { id: 1 } } as Message));
    expect(sendMessage.mock.calls[0][1]).toContain(expected);
    expect(sendMessage.mock.calls[0][2].reply_markup.inline_keyboard).toHaveLength(2);
  });

  const press = async (userId: number, editMessageText = vi.fn().mockResolvedValue({})) => {
    const answerCallbackQuery = vi.fn().mockResolvedValue(true);
    const sendMessage = vi.fn().mockResolvedValue({});
    const client = { sendMessage, editMessageText, answerCallbackQuery };
    await new UdBot(client as unknown as TelegramClient).handleCallbackQuery({
      id: "q",
      from: { id: userId },
      data: "stats:week",
      message: { chat: { id: 1 }, message_id: 5 },
    } as CallbackQuery);
    return { editMessageText, answerCallbackQuery };
  };

  it("a stats button edits the message for the admin", async () => {
    const { editMessageText, answerCallbackQuery } = await press(99);
    expect(editMessageText).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("Last 7 days"),
      expect.objectContaining({ chat_id: 1, message_id: 5, parse_mode: "HTML" }),
    );
    expect(answerCallbackQuery).toHaveBeenCalledExactlyOnceWith("q", { text: undefined });
  });

  it("a stats button does nothing for anyone else", async () => {
    const { editMessageText, answerCallbackQuery } = await press(98);
    expect(editMessageText).not.toHaveBeenCalled();
    expect(answerCallbackQuery.mock.calls[0][1].text).toContain("Only the bot admin");
  });

  it("a stats button still answers when the edit fails", async () => {
    const { answerCallbackQuery } = await press(99, vi.fn().mockRejectedValue(new Error("boom")));
    expect(answerCallbackQuery.mock.calls[0][1].text).toContain("something broke");
  });

  it("does not throw on unserializable details or non-Error values", async () => {
    const sendMessage = vi.fn().mockResolvedValue({});
    const bot = makeBot(sendMessage as unknown as TelegramClient["sendMessage"]);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;

    await expect(bot.logToTelegram("hello", cyclic)).resolves.toBeUndefined();
    await expect(bot.handleError(undefined as unknown as Error)).resolves.toBeUndefined();
    expect(sendMessage).toHaveBeenNthCalledWith(1, "12345", "hello");
  });
});

describe("WOTD review access", () => {
  const sendMessage = vi.fn().mockResolvedValue({ message_id: 1 });
  const answerCallbackQuery = vi.fn();
  const client = { sendMessage, answerCallbackQuery } as unknown as TelegramClient;

  it("only lets the admin use the buttons", async () => {
    await new UdBot(client).handleCallbackQuery({
      id: "q",
      data: "wotd:approve:1",
      from: { id: 5 },
      message: { message_id: 1, chat: { id: 5 } },
    } as unknown as CallbackQuery);
    expect(answerCallbackQuery).toHaveBeenCalledExactlyOnceWith("q", {
      text: "Only the bot admin can use these buttons.",
    });
  });

  it("only takes GIFs from the admin", async () => {
    const gifFrom = (id: number): Message =>
      ({ chat: { id, type: "private" }, from: { id }, animation: { file_id: "f" } }) as unknown as Message;
    await new UdBot(client).routeMessage(gifFrom(5));
    expect(sendMessage.mock.lastCall?.[1]).toContain("go-to for English slang");
    await new UdBot(client).routeMessage(gifFrom(99));
    expect(sendMessage.mock.lastCall?.[1]).toContain("no word under review");
  });
});

describe("/admin", () => {
  const sendMessage = vi.fn().mockResolvedValue({});
  const send = (userId: number, chatId: number, type: string): Promise<void> =>
    new UdBot({ sendMessage } as unknown as TelegramClient).routeMessage({
      text: "/admin",
      chat: { id: chatId, type },
      from: { id: userId },
    } as unknown as Message);

  it.each([
    ["a private chat", 99, "private"],
    ["the log chat", 12345, "supergroup"],
  ])("lists the commands to the admin in %s", async (_name, chatId, type) => {
    sendMessage.mockClear();
    await send(99, chatId, type);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(
      chatId,
      expect.stringMatching(/Word of the day[^]*\/review[^]*Stats[^]*\/stats/),
      { parse_mode: "HTML" },
    );
  });

  it("shows anyone else the normal help", async () => {
    sendMessage.mockClear();
    await send(5, 5, "private");
    expect(sendMessage.mock.lastCall?.[1]).toContain("go-to for English slang");
  });
});
