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
  return { ...actual, logChatId: "12345", statsPostTime: "stats-time" };
});

import { UdBot } from "./ud-bot";
import { BotCommand } from "./bot-command";
import type { Message } from "./shared/telegram/types";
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
      if (messages === 2) expect(sendMessage.mock.calls[1][1]).toContain("Últimos 7 días");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["/stats month", "Últimos 30 días"],
    ["/stats 2026-06-15", "Lunes 15 jun 2026"],
    ["/stats nope", "doesn’t fit the format"],
  ])("answers %s", async (text, expected) => {
    const sendMessage = vi.fn().mockResolvedValue({});
    const bot = makeBot(sendMessage as unknown as TelegramClient["sendMessage"]);
    await bot.handleStatsCommand(new BotCommand({ text, chat: { id: 1 } } as Message));
    expect(sendMessage.mock.calls[0][1]).toContain(expected);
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
