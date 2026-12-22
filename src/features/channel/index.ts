import { Cron } from "croner";
import { sendWord } from "./sender";
import logger from "../../logger";
import { channelId, channelPostTime, logChatId, wotdAnnouncementTime } from "../../config";
import { runSafely } from "../../shared/telegram/safe";
import type { TelegramClient } from "../../shared/telegram/client";

export async function init(client: TelegramClient): Promise<void> {
  if (channelId == null) {
    logger.warn("CHANNEL_ID is not defined, aborting WOTD");
    return;
  }

  if (channelPostTime == null) {
    logger.warn("CHANNEL_POST_TIME is not defined, aborting WOTD");
    return;
  }

  const postChatId = channelId;
  const previewChatId = logChatId;

  if (wotdAnnouncementTime != null && previewChatId != null) {
    await schedule(client, "WOTD announcement", wotdAnnouncementTime, () =>
      sendWord(client, previewChatId, false),
    );
  }

  await schedule(client, "WOTD channel post", channelPostTime, () =>
    sendWord(client, postChatId, true),
  );
}

// The outer runSafely covers ONSTART runs and invalid cron expressions; the
// inner one covers each scheduled run.
function schedule(
  client: TelegramClient,
  name: string,
  time: string,
  task: () => Promise<void>,
): Promise<void> {
  return runSafely(client, name, async () => {
    if (time === "ONSTART") {
      await task();
      return;
    }
    logger.log(`Scheduling ${name} at ${time}`);
    new Cron(time, () => runSafely(client, name, task));
  });
}
