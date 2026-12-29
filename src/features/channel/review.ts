import UrbanApi from "../definitions/api";
import encode from "../definitions/encoder";
import logger from "../../logger";
import { describeError } from "../../shared/retry";
import type { TelegramClient } from "../../shared/telegram/client";
import type { CallbackQuery, InlineKeyboardMarkup, Message } from "../../shared/telegram/types";
import { dayLabel, occasionLabel } from "./labels";
import {
  getQueued,
  getReviewedDefId,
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
type Action = "approve" | "reject" | "nogif" | "undo";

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

/** Shows the word on screen again, or the next one to review. */
export async function startReview(client: TelegramClient, chatId: number): Promise<void> {
  const entry = getWordInReview() ?? listPending()[0];
  if (entry === undefined) {
    await client.sendMessage(chatId, "✅ No queda nada por revisar. Mira las próximas con /queue");
    return;
  }
  await showWord(client, chatId, entry);
}

/** Sends the word as it would look in the channel, then the buttons. */
async function showWord(client: TelegramClient, chatId: number, entry: QueuedWotd): Promise<void> {
  const { defId, word, gif } = entry;
  const remember = ({ message_id }: Message): void => saveReviewMessage(message_id, defId);

  const def = await UrbanApi.getById(defId);
  if (def === undefined) {
    removeFromQueue(defId);
    await client.sendMessage(chatId, `«${word}» ya no existe en UD, la quito de la cola`);
    await startReview(client, chatId);
    return;
  }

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
    await client.sendMessage(chatId, controlText(entry) + gifError, {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [button("✅ Aceptar", "approve", entry), button("❌ Rechazar", "reject", entry)],
          ...(gif != null ? [[button("🎞 Quitar GIF", "nogif", entry)]] : []),
        ],
      },
    }),
  );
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
export async function handleReviewButton(
  client: TelegramClient,
  { id, data, message }: CallbackQuery,
): Promise<void> {
  const [action, defId] = (data ?? "").slice(PREFIX.length).split(":");
  const entry = getQueued(Number(defId));
  if (entry === undefined || message == null) {
    await client.answerCallbackQuery(id, { text: "Ya se publicó o no está en la cola" });
    return;
  }
  const chatId = message.chat.id;
  const onScreen = getWordInReview();
  const editControl = async (result: string, buttons: InlineKeyboardMarkup["inline_keyboard"]) => {
    try {
      await client.editMessageText(`${title(entry)}\n\n${result}`, {
        chat_id: chatId,
        message_id: message.message_id,
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: buttons },
      });
    } catch (error) {
      // The decision is already saved, so go on with the review.
      logger.warn("Could not edit the review message: %s", describeError(error));
    }
  };

  if (action === "nogif" || action === "undo") {
    if (action === "nogif") setGif(entry.defId, null);
    else setStatus(entry.defId, "pending");
    await client.answerCallbackQuery(id);
    await editControl("⬇️ Sigue abajo", []);
    await showWord(client, chatId, getQueued(entry.defId) ?? entry);
    return;
  }

  const approved = action === "approve";
  const changed = setStatus(entry.defId, approved ? "approved" : "rejected");
  await client.answerCallbackQuery(id);
  // A second tap on the same button.
  if (!changed) return;
  await editControl(approved ? "✅ Aceptada" : "❌ Rechazada", [
    [button("↩️ Deshacer", "undo", entry)],
  ]);

  const { date } = entry;
  const isCovered = ({ status }: QueuedWotd): boolean =>
    status === "approved" || status === "pending";
  if (date != null && !listQueue().some((other) => other.date === date && isCovered(other))) {
    await client.sendMessage(
      chatId,
      `⚠️ ${dayLabel(date)}${occasionLabel(entry)} se queda sin palabra especial`,
      { parse_mode: "HTML" },
    );
  }

  // After changing an earlier word, the one on screen is still waiting.
  if (onScreen !== undefined && getWordInReview()?.defId === onScreen.defId) return;
  await startReview(client, chatId);
}

/**
 * Uses a GIF, or a link to one, for the word it replies to or else the one on
 * screen. False if the message has nothing to do with the review.
 */
export async function handleReviewGif(client: TelegramClient, message: Message): Promise<boolean> {
  const link = message.text != null && GIF_LINK.test(message.text) ? message.text : undefined;
  const gif = message.animation?.file_id ?? link;
  if (gif === undefined) return false;

  const repliedTo =
    message.reply_to_message != null
      ? getReviewedDefId(message.reply_to_message.message_id)
      : undefined;
  const chatId = message.chat.id;
  const entry = repliedTo !== undefined ? getQueued(repliedTo) : getWordInReview();
  if (entry === undefined) {
    await client.sendMessage(
      chatId,
      repliedTo !== undefined
        ? "Esa palabra ya se publicó o no está en la cola, no he cambiado nada"
        : "No hay ninguna palabra en revisión. Empieza con /review, o responde a una anterior",
    );
    return true;
  }
  setGif(entry.defId, gif);
  await showWord(client, chatId, getQueued(entry.defId) ?? entry);
  return true;
}
