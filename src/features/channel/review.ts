import UrbanApi from "../definitions/api";
import encode from "../definitions/encoder";
import logger from "../../logger";
import { describeError } from "../../shared/retry";
import type { TelegramClient } from "../../shared/telegram/client";
import type {
  CallbackQuery,
  InlineKeyboardButton,
  InlineKeyboardMarkup,
  Message,
} from "../../shared/telegram/types";
import { nextPostDate } from ".";
import { dayLabel, occasionLabel, votesLabel, whenLabel } from "./labels";
import { nextToReview, planDays } from "./plan";
import { queueScreen } from "./queue-report";
import { Action, isReason, parseReviewButton, REASONS, reviewButton } from "./review-button";
import {
  addReason,
  forgetReviewMessages,
  getLastReviewed,
  getOptions,
  getQueued,
  getReviewMessages,
  getWordOfMessage,
  getWordOnScreen,
  isOutdated,
  isTopical,
  listPending,
  listQueue,
  postpone,
  QueuedWotd,
  rejectOptions,
  removeFromQueue,
  saveReviewMessage,
  setGif,
  setStatus,
  undoDecision,
} from "./queue";
import { sendWordText } from "./sender";

// Other links are searched on UD, like any text.
const GIF_LINK = /^https:\/\/\S+\.(gif|mp4)(\?\S*)?$/i;

const button = (text: string, action: Action, { defId }: QueuedWotd): InlineKeyboardButton =>
  reviewButton(text, action, defId);

// One at a time, so that quick taps cannot mix the messages of two words.
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task);
  queue = result.catch(() => undefined);
  return result;
}

/** Shows the word on screen again, or the next one. */
export function startReview(client: TelegramClient, chatId: number): Promise<void> {
  return inOrder(() => showNext(client, chatId));
}

/** Shows the words about current topics, to choose one for the next post. */
export function startNews(client: TelegramClient, chatId: number): Promise<void> {
  return inOrder(() => showNews(client, chatId));
}

/** Like `showNext`. With nothing to choose, says what will be posted. */
async function showNews(
  client: TelegramClient,
  chatId: number,
  notice = "",
  rejected?: QueuedWotd,
): Promise<void> {
  const date = nextPostDate();
  const pending = listPending(date).filter(isTopical);
  const onScreen = getWordOnScreen();
  const entry = pending.find(({ defId }) => defId === onScreen?.defId) ?? pending[0];
  if (entry !== undefined) {
    await showWord(client, chatId, entry, notice, rejected);
    return;
  }
  const planned = getPlanned(date);
  const word = planned !== undefined ? `<b>${encode(planned.word)}</b>` : "One of UD's picks";
  const icon = planned !== undefined && isTopical(planned) ? "✅" : "📰 No current topics to choose.";
  await showEnd(client, chatId, `${notice}${icon} ${word} goes out ${whenLabel(date)}`, true, rejected);
}

/** The approved word for the next post, if there is one. */
const getPlanned = (date: string): QueuedWotd | undefined => planDays(date)[0]?.entry;

/** Leaves only a text on screen, with a button to go back. */
async function showEnd(
  client: TelegramClient,
  chatId: number,
  text: string,
  topical: boolean,
  rejected?: QueuedWotd,
): Promise<void> {
  await replaceScreen(client, chatId, async () => {
    await askReason(client, chatId, rejected);
    const { message_id } = await client.sendMessage(chatId, text, {
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: backButton(topical) },
    });
    saveReviewMessage(message_id, null);
  });
}

/**
 * Replaces the screen with the next word, below `notice` if there is one. If a
 * word has just been rejected, it also asks why.
 */
async function showNext(
  client: TelegramClient,
  chatId: number,
  notice = "",
  rejected?: QueuedWotd,
): Promise<void> {
  const next = nextToReview(nextPostDate());
  // Stays on the same word, unless another day has become more urgent.
  const onScreen = getWordOnScreen();
  const isSameTurn =
    onScreen?.status === "pending" &&
    onScreen.date === next?.date &&
    !isTopical(onScreen);
  const entry = isSameTurn ? onScreen : next;
  if (entry !== undefined) {
    await showWord(client, chatId, entry, notice, rejected);
    return;
  }
  const text = `${notice}✅ Nothing left to review. See what is coming with /queue`;
  await showEnd(client, chatId, text, false, rejected);
}

/** Goes before the word, so that the last message is always about the one on screen. */
async function askReason(
  client: TelegramClient,
  chatId: number,
  rejected?: QueuedWotd,
): Promise<void> {
  if (rejected === undefined) return;
  const reasons = Object.entries(REASONS).map(([action, text]) =>
    button(text, action as Action, rejected),
  );
  const { message_id } = await client.sendMessage(
    chatId,
    `❌ Rejected “${encode(rejected.word)}”. Why?\n<i>Optional. You can also reply to this message</i>`,
    {
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [reasons.slice(0, 2), reasons.slice(2)] },
    },
  );
  saveReviewMessage(message_id, rejected.defId);
}

/** Leaves the reason in the message that asked for it, without its buttons. */
async function showReason(
  client: TelegramClient,
  chatId: number,
  messageId: number,
  defId: number,
): Promise<void> {
  const { word, reason } = getQueued(defId) as QueuedWotd;
  await client.editMessageText(`❌ Rejected “${encode(word)}”: ${encode(reason ?? "")}`, {
    chat_id: chatId,
    message_id: messageId,
    parse_mode: "HTML",
  });
}

/**
 * Saves a reply to the question of why a word was rejected. False if the message
 * is not one.
 */
export async function handleReviewReply(
  client: TelegramClient,
  message: Message,
): Promise<boolean> {
  const { text, reply_to_message: question } = message;
  if (text == null || text.startsWith("/") || question == null) return false;
  return inOrder(async () => {
    const entry = getWordOfMessage(question.message_id);
    if (entry === undefined || !addReason(entry.defId, text)) return false;
    // So that the reply is deleted along with the word on screen.
    saveReviewMessage(message.message_id, getWordOnScreen()?.defId ?? null);
    await showReason(client, message.chat.id, question.message_id, entry.defId);
    return true;
  });
}

/** Sends the new messages and only then deletes the old ones, in case it fails. */
async function replaceScreen(
  client: TelegramClient,
  chatId: number,
  send: () => Promise<void>,
): Promise<void> {
  const old = getReviewMessages();
  await send();
  forgetReviewMessages(old);
  // Telegram takes up to 100 at once.
  for (let i = 0; i < old.length; i += 100) {
    try {
      await client.deleteMessages(chatId, old.slice(i, i + 100));
    } catch (error) {
      // They stay in the chat, for example if they are more than 48 hours old.
      logger.warn("Could not delete review messages: %s", describeError(error));
    }
  }
}

/** Shows the word as it would look in the channel, then the buttons. */
async function showWord(
  client: TelegramClient,
  chatId: number,
  entry: QueuedWotd,
  notice = "",
  rejected?: QueuedWotd,
): Promise<void> {
  const { defId, word, gif } = entry;
  const def = await UrbanApi.getById(defId);
  if (def === undefined) {
    removeFromQueue(defId);
    const removed = `⚠️ “${encode(word)}” no longer exists on UD, so I removed it\n\n`;
    const showOther = isTopical(entry) ? showNews : showNext;
    await showOther(client, chatId, notice + removed, rejected);
    return;
  }

  await replaceScreen(client, chatId, async () => {
    await askReason(client, chatId, rejected);
    const remember = ({ message_id }: Message): void => saveReviewMessage(message_id, defId);
    remember(await sendWordText(client, chatId, def));
    let gifError = "";
    if (gif != null) {
      try {
        remember(await client.sendDocument(chatId, gif));
      } catch (error) {
        logger.error("Review GIF failed:", error);
        gifError = `\n\n⚠️ The GIF does not work: ${encode(describeError(error))}`;
      }
    }
    remember(
      await client.sendMessage(chatId, notice + controlText(entry) + gifError, {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            ...decisionButtons(entry),
            ...(gif != null ? [[button("🎞 Remove GIF", "nogif", entry)]] : []),
            ...(entry.status === "pending" ? backButton(isTopical(entry)) : []),
          ],
        },
      }),
    );
  });
}

/** The pending words for the same special day or, if topical, for the next post. */
function optionsOf(entry: QueuedWotd): QueuedWotd[] {
  const from = nextPostDate();
  return getOptions(entry).filter(
    (other) => other.status === "pending" && !(isTopical(other) && isOutdated(other, from)),
  );
}

function decisionButtons(entry: QueuedWotd): InlineKeyboardMarkup["inline_keyboard"] {
  if (entry.status === "approved") {
    return [[button("✅ Keep it", "close", entry), button("🗑 Withdraw", "reject", entry)]];
  }
  const options = optionsOf(entry);
  const approve = isTopical(entry) ? `✅ Post it ${whenLabel(nextPostDate())}` : "✅ Approve";
  if (options.length > 1) {
    return [
      options.map((option, i) =>
        button(option.defId === entry.defId ? `· ${i + 1} ·` : `${i + 1}`, "show", option),
      ),
      [button(approve, "approve", entry), button("❌ None of these", "none", entry)],
    ];
  }
  const rows = [[button(approve, "approve", entry), button("❌ Reject", "reject", entry)]];
  const isUndated = (other: QueuedWotd): boolean => other.date == null && !isTopical(other);
  if (isUndated(entry) && listPending(nextPostDate()).filter(isUndated).length > 1) {
    rows.push([button("⏭ Later", "later", entry)]);
  }
  return rows;
}

/** Undoes the last decision, if it was about the same kind of word. */
function backButton(topical: boolean): InlineKeyboardMarkup["inline_keyboard"] {
  const previous = getLastReviewed();
  if (previous === undefined || isTopical(previous) !== topical) return [];
  const icon = previous.status === "approved" ? "✅" : "❌";
  const name = previous.date != null ? dayLabel(previous.date) : `“${previous.word}”`;
  return [[button(`↩️ Back to ${name} ${icon}`, "back", previous)]];
}

/** What the admin needs to decide, in blocks separated by blank lines. */
function controlText(entry: QueuedWotd): string {
  const { defId, word, gif, status } = entry;
  const heading = [`<b>${encode(word)}</b>`];
  if (entry.upvotes != null) heading.push(votesLabel(entry));

  const progress: string[] = [];
  if (status === "pending") {
    const options = optionsOf(entry);
    if (options.length > 1) {
      const position = options.findIndex((other) => other.defId === defId) + 1;
      progress.push(`🔢 Option ${position} of ${options.length}: see them all before choosing`);
    }
    if (!isTopical(entry)) {
      const left = listPending(nextPostDate()).filter((other) => !isTopical(other));
      progress.push(`📝 ${left.length} left to review`);
    }
  }

  const hint = [`🎞 <i>Send me a GIF to ${gif != null ? "replace this one" : "add it"}</i>`];
  return [heading, kindLines(entry), scheduleLines(entry), progress, hint]
    .filter((block) => block.length > 0)
    .map((block) => block.join("\n"))
    .join("\n\n");
}

function kindLines({ date, expires, occasion }: QueuedWotd): string[] {
  const kind =
    date != null ? "⭐ Special day" : expires != null ? "📰 Current topic" : "🔄 Any day";
  return occasion != null ? [`<b>${kind}</b>`, encode(occasion)] : [`<b>${kind}</b>`];
}

function scheduleLines(entry: QueuedWotd): string[] {
  const { defId, date, status } = entry;
  if (isTopical(entry) && status === "pending") return newsLines(nextPostDate());
  const day =
    date ?? planDays(nextPostDate(), defId).find((d) => d.entry?.defId === defId)?.date;
  const lines: string[] = [];
  if (status === "approved") lines.push("✅ Already approved");
  if (day !== undefined) {
    lines.push(`📅 ${status === "approved" ? "Goes" : "Would go"} out on ${dayLabel(day)}`);
  }
  return lines;
}

/** What choosing a word about a current topic would change. */
function newsLines(date: string): string[] {
  const planned = getPlanned(date);
  if (planned === undefined) return [`📅 Would go out ${whenLabel(date)}`];
  const word = `<b>${encode(planned.word)}</b>`;
  const lines = [`📅 Would go out ${whenLabel(date)} instead of ${word}`];
  if (planned.date != null || isTopical(planned)) {
    lines.push(`⚠️ ${word} would not be posted any other day`);
  }
  return lines;
}

/** Handles a button, which must come from the admin. */
export function handleReviewButton(client: TelegramClient, query: CallbackQuery): Promise<void> {
  return inOrder(() => pressButton(client, query));
}

async function pressButton(
  client: TelegramClient,
  { id, data, message }: CallbackQuery,
): Promise<void> {
  const { action, defId } = parseReviewButton(data);
  if (message != null && (action === "edit" || action === "list")) {
    await client.answerCallbackQuery(id);
    const { text, reply_markup } = queueScreen(nextPostDate(), action === "edit");
    await client.editMessageText(text, {
      chat_id: message.chat.id,
      message_id: message.message_id,
      parse_mode: "HTML",
      reply_markup,
    });
    return;
  }
  if (message != null && isReason(action)) {
    await client.answerCallbackQuery(id);
    // Without the emoji.
    if (addReason(defId, REASONS[action].replace(/^\S+ /, ""))) {
      await showReason(client, message.chat.id, message.message_id, defId);
    }
    return;
  }
  // Also ignores a second tap, as the word is no longer the one on screen.
  const onScreen = getWordOnScreen();
  let entry = action === "back" ? getLastReviewed() : onScreen;
  if (action === "show" && onScreen !== undefined) {
    entry = optionsOf(onScreen).find((option) => option.defId === defId);
  }
  if (action === "open") entry = getQueued(defId);
  if (entry?.defId !== defId || message == null) {
    await client.answerCallbackQuery(id, { text: "That button is out of date. Go on with /review or /news" });
    return;
  }
  await client.answerCallbackQuery(id);
  const chatId = message.chat.id;

  if (action === "show" && entry.defId === onScreen?.defId) return;
  if (action === "close") {
    await replaceScreen(client, chatId, async () => undefined);
    return;
  }
  if (["nogif", "back", "show", "open"].includes(action)) {
    if (action === "nogif") setGif(entry.defId, null);
    if (action === "back") undoDecision(entry);
    await showWord(client, chatId, getQueued(entry.defId) ?? entry);
    return;
  }

  const { date } = entry;
  if (action === "later") {
    postpone(entry.defId);
    const next = nextToReview(nextPostDate());
    if (next !== undefined) await showWord(client, chatId, next);
    return;
  }
  if (action === "none") rejectOptions(entry);
  else setStatus(entry.defId, action === "approve" ? "approved" : "rejected");
  const isCovered = ({ status }: QueuedWotd): boolean =>
    status === "approved" || status === "pending";
  const isLost =
    date != null && !listQueue().some((other) => other.date === date && isCovered(other));
  const showOther = isTopical(entry) ? showNews : showNext;
  await showOther(
    client,
    chatId,
    isLost
      ? `⚠️ ${dayLabel(date)}${occasionLabel(entry)} is left without a special word\n\n`
      : entry.status === "approved" && action === "reject"
        ? `🗑 “${encode(entry.word)}” will not be posted\n\n`
        : "",
    action === "approve" ? undefined : entry,
  );
}

/**
 * Uses a GIF, or a link to one, for the word on screen. False if the message has
 * nothing to do with the review.
 */
export async function handleReviewGif(client: TelegramClient, message: Message): Promise<boolean> {
  const link = message.text != null && GIF_LINK.test(message.text) ? message.text : undefined;
  const gif = message.animation?.file_id ?? link;
  if (gif === undefined) return false;

  await inOrder(async () => {
    const entry = getWordOnScreen();
    if (entry === undefined) {
      await client.sendMessage(
        message.chat.id,
        "There is no word on screen. Start with /review",
      );
      return;
    }
    // So that the GIF is deleted along with the word on screen.
    saveReviewMessage(message.message_id, entry.defId);
    setGif(entry.defId, gif);
    await showWord(client, message.chat.id, getQueued(entry.defId) ?? entry);
  });
  return true;
}
