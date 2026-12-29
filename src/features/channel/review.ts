import UrbanApi from "../definitions/api";
import encode from "../definitions/encoder";
import logger from "../../logger";
import { describeError } from "../../shared/retry";
import type { TelegramClient } from "../../shared/telegram/client";
import type { CallbackQuery, InlineKeyboardMarkup, Message } from "../../shared/telegram/types";
import { dayLabel, occasionLabel } from "./labels";
import {
  forgetReviewMessages,
  getLastReviewed,
  getQueued,
  getReviewMessages,
  getWordInReview,
  listPending,
  listQueue,
  QueuedWotd,
  removeFromQueue,
  saveReviewMessage,
  setGif,
  setStatus,
} from "./queue";
import { sendWordText } from "./sender";

/** Never found in definition buttons, whose data is base64. */
const PREFIX = "wotd:";
type Action = "approve" | "reject" | "nogif" | "back";

// Other links are searched on UD, like any text.
const GIF_LINK = /^https:\/\/\S+\.(gif|mp4)(\?\S*)?$/i;

const button = (
  text: string,
  action: Action,
  { defId }: QueuedWotd,
): InlineKeyboardMarkup["inline_keyboard"][0][0] => ({
  text,
  callback_data: `${PREFIX}${action}:${defId}`,
});

export const isReviewButton = (data: string | undefined): boolean =>
  data?.startsWith(PREFIX) ?? false;

// One at a time, so that quick taps cannot mix the messages of two words.
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task);
  queue = result.catch(() => undefined);
  return result;
}

/** Shows the word on screen again, or the next one. `message` is the command. */
export function startReview(client: TelegramClient, message: Message): Promise<void> {
  return inOrder(() => {
    saveUserMessage(message);
    return showNext(client, message.chat.id);
  });
}

/** Deletes a message from the user along with the word on screen. */
function saveUserMessage({ message_id }: Message): void {
  saveReviewMessage(message_id, getWordInReview()?.defId ?? null);
}

/** Replaces the screen with the next word, below `notice` if there is one. */
async function showNext(client: TelegramClient, chatId: number, notice = ""): Promise<void> {
  const entry = getWordInReview() ?? listPending()[0];
  if (entry !== undefined) {
    await showWord(client, chatId, entry, notice);
    return;
  }
  await replaceScreen(client, chatId, async () => {
    const { message_id } = await client.sendMessage(
      chatId,
      `${notice}✅ No queda nada por revisar. Mira las próximas con /queue`,
      { parse_mode: "HTML", reply_markup: { inline_keyboard: backButton() } },
    );
    saveReviewMessage(message_id, null);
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
): Promise<void> {
  const { defId, word, gif } = entry;
  const def = await UrbanApi.getById(defId);
  if (def === undefined) {
    removeFromQueue(defId);
    await showNext(client, chatId, `${notice}⚠️ «${encode(word)}» ya no existe en UD, la he quitado\n\n`);
    return;
  }

  await replaceScreen(client, chatId, async () => {
    const remember = ({ message_id }: Message): void => saveReviewMessage(message_id, defId);
    remember(await sendWordText(client, chatId, def));
    let gifError = "";
    if (gif != null) {
      try {
        remember(await client.sendDocument(chatId, gif));
      } catch (error) {
        logger.error("Review GIF failed:", error);
        gifError = `\n⚠️ El GIF no funciona: ${encode(describeError(error))}`;
      }
    }
    remember(
      await client.sendMessage(chatId, notice + controlText(entry) + gifError, {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [button("✅ Aceptar", "approve", entry), button("❌ Rechazar", "reject", entry)],
            ...(gif != null ? [[button("🎞 Quitar GIF", "nogif", entry)]] : []),
            ...backButton(),
          ],
        },
      }),
    );
  });
}

function backButton(): InlineKeyboardMarkup["inline_keyboard"] {
  const previous = getLastReviewed();
  if (previous === undefined) return [];
  const icon = previous.status === "approved" ? "✅" : "❌";
  return [[button(`↩️ Volver a «${previous.word}» ${icon}`, "back", previous)]];
}

function controlText(entry: QueuedWotd): string {
  const { defId, date, gif } = entry;
  const lines = [title(entry)];
  if (date != null) {
    const options = listQueue().filter((other) => other.date === date);
    if (options.length > 1) {
      const position = options.findIndex((other) => other.defId === defId) + 1;
      lines.push(`Opción ${position} de ${options.length} para ese día`);
    }
  }
  lines.push(`Quedan ${listPending().length} por revisar`);
  lines.push(`<i>Envíame un GIF para ${gif != null ? "cambiarlo" : "añadírselo"}</i>`);
  return lines.join("\n");
}

function title(entry: QueuedWotd): string {
  const when =
    entry.date != null
      ? `⭐ Día especial: ${dayLabel(entry.date)}${occasionLabel(entry)}`
      : "🔄 Cualquier día";
  return `<b>${encode(entry.word)}</b>\n${when}`;
}

/** Handles a button, which must come from the admin. */
export function handleReviewButton(client: TelegramClient, query: CallbackQuery): Promise<void> {
  return inOrder(() => pressButton(client, query));
}

async function pressButton(
  client: TelegramClient,
  { id, data, message }: CallbackQuery,
): Promise<void> {
  const [action, defId] = (data ?? "").slice(PREFIX.length).split(":");
  // Also ignores a second tap, as the word is no longer the one on screen.
  const entry = action === "back" ? getLastReviewed() : getWordInReview();
  if (entry?.defId !== Number(defId) || message == null) {
    await client.answerCallbackQuery(id, { text: "Ese botón ya no vale. Sigue con /review" });
    return;
  }
  await client.answerCallbackQuery(id);
  const chatId = message.chat.id;

  if (action === "nogif" || action === "back") {
    if (action === "nogif") setGif(entry.defId, null);
    else setStatus(entry.defId, "pending");
    await showWord(client, chatId, getQueued(entry.defId) ?? entry);
    return;
  }

  setStatus(entry.defId, action === "approve" ? "approved" : "rejected");
  const { date } = entry;
  const isCovered = ({ status }: QueuedWotd): boolean =>
    status === "approved" || status === "pending";
  const isLost =
    date != null && !listQueue().some((other) => other.date === date && isCovered(other));
  await showNext(
    client,
    chatId,
    isLost
      ? `⚠️ ${dayLabel(date)}${occasionLabel(entry)} se queda sin palabra especial\n\n`
      : "",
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
    const entry = getWordInReview();
    if (entry === undefined) {
      await client.sendMessage(
        message.chat.id,
        "No hay ninguna palabra en revisión. Empieza con /review",
      );
      return;
    }
    saveUserMessage(message);
    setGif(entry.defId, gif);
    await showWord(client, message.chat.id, getQueued(entry.defId) ?? entry);
  });
  return true;
}
