import { setDefaultAutoSelectFamilyAttemptTimeout } from "net";
import { TelegramClient } from "./shared/telegram/client";
import { Poller } from "./shared/telegram/poller";
import { route } from "./shared/telegram/router";
import { UdBot } from "./ud-bot";
import { init as initChannel } from "./features/channel";
import logger from "./logger";
import { runSafely } from "./shared/telegram/safe";
import { botToken } from "./config";

// By default Node gives up on an address after 250ms, before the OS resends a
// lost packet (after 1s, then 3s). Without working IPv6 there is no other
// address to fall back to, so a single lost packet made the request fail.
setDefaultAutoSelectFamilyAttemptTimeout(5000);

const client = new TelegramClient(botToken);
export const bot = new UdBot(client);

const poller = new Poller(
  botToken,
  (update) => route(update, bot.getHandlers(), (e) => void bot.handleError(e)),
  (error) => void bot.handleError(error),
);

const start = async (): Promise<void> => {
  await bot.logToTelegram("Bot started");
  await runSafely(client, "Opening database", () => bot.openDatabase());
  // Before initChannel: an ONSTART post may spend minutes retrying.
  poller.start();
  await initChannel(client);
};

logger.log("Starting...");
// Safe to leave floating: every step above handles its own errors.
void start();
