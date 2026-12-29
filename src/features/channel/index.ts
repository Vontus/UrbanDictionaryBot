import { Cron } from "croner";
import { sendWord } from "./sender";
import { countUndated, listPending } from "./queue";
import { formatDate } from "../stats/date";
import logger from "../../logger";
import { channelId, channelPostTime, logChatId, wotdAnnouncementTime } from "../../config";
import { notifyLogChat, runSafely } from "../../shared/telegram/safe";
import type { TelegramClient } from "../../shared/telegram/client";

const LOW_QUEUE = 5;

/** The day of the next channel post, which is the one a preview must show. */
export function nextPostDate(): string {
  const next =
    channelPostTime != null && channelPostTime !== "ONSTART"
      ? new Cron(channelPostTime).nextRun()
      : null;
  return formatDate(next ?? new Date());
}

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
    await schedule(client, "WOTD announcement", wotdAnnouncementTime, async () => {
      const date = nextPostDate();
      await sendWord(client, previewChatId, false, date);
      if (listPending().some((entry) => entry.date === date)) {
        await notifyLogChat(client, `There are words for ${date} waiting for your /review`);
      }
      const left = countUndated();
      if (left < LOW_QUEUE) {
        await notifyLogChat(client, `WOTD queue is running low: ${left} undated words left`);
      }
    });
  }

  await schedule(client, "WOTD channel post", channelPostTime, () =>
    sendWord(client, postChatId, true, formatDate(new Date())),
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
