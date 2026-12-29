import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const getById = vi.hoisted(() => vi.fn());
vi.mock("../definitions/api", () => ({ default: { getById } }));

import { handleReviewButton, handleReviewGif, startReview } from "./review";
import { addToQueue, getQueued, listQueue, setStatus } from "./queue";
import { queueReport } from "./queue-report";
import { saveSentChannelDef } from "./store";
import { getDatabase } from "../../database";
import { UdDefinition } from "../definitions/definition";
import type { TelegramClient } from "../../shared/telegram/client";
import type { CallbackQuery, Message } from "../../shared/telegram/types";

const CHAT = 99;
let nextId = 1;
/** Everything sent to the chat, as "text" or "GIF <gif>". */
let sent: { id: number; text: string }[];
const send = async (_chat: unknown, text: string): Promise<{ message_id: number }> => {
  sent.push({ id: nextId, text });
  return { message_id: nextId++ };
};
const sendDocument = vi.fn();
const editMessageText = vi.fn();
const answerCallbackQuery = vi.fn();
const client = {
  sendMessage: send,
  sendDocument,
  editMessageText,
  answerCallbackQuery,
} as unknown as TelegramClient;

const last = (): string => sent[sent.length - 1].text;
const press = (data: string): Promise<void> =>
  handleReviewButton(client, {
    id: "q",
    data: `wotd:${data}`,
    message: { message_id: 1, chat: { id: CHAT } },
  } as unknown as CallbackQuery);
const sendGif = (fileId: string, replyTo?: number): Promise<boolean> =>
  handleReviewGif(client, {
    chat: { id: CHAT },
    animation: { file_id: fileId },
    ...(replyTo != null && { reply_to_message: { message_id: replyTo } }),
  } as unknown as Message);
const statusOf = (defId: number): string | undefined => getQueued(defId)?.status;

const date = "2027-02-14";
const word = (defId: number): { defId: number; word: string } => ({ defId, word: `w${defId}` });

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 30, 12), toFake: ["Date"] });
  getDatabase().db.exec(
    "DELETE FROM wotd_queue; DELETE FROM sent_defs; DELETE FROM wotd_review_messages",
  );
  sent = [];
  vi.resetAllMocks();
  sendDocument.mockImplementation((chat, gif: string) => send(chat, `GIF ${gif}`));
  getById.mockImplementation(
    async (defid: number) => new UdDefinition({ defid, word: `w${defid}`, definition: "d", example: "e" }),
  );
  const problems = await addToQueue([
    { ...word(1), gif: "https://example.com/1.gif" },
    word(2),
    { ...word(3), date, occasion: "San Valentín" },
    { ...word(4), date, occasion: "San Valentín" },
  ]);
  expect(problems).toEqual([]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("WOTD review", () => {
  it("goes through the special days first, then the rest, skipping spare options", async () => {
    await startReview(client, CHAT);
    expect(sent[0].text).toContain("#WordOfTheDay");
    expect(last()).toContain("<b>w3</b>\n⭐ Día especial: dom, 14 feb · San Valentín\nOpción 1 de 2");

    await press("reject:3");
    expect(last()).toContain("Opción 2 de 2");
    await press("undo:3");
    await press("approve:3");
    expect(statusOf(4)).toBe("skipped");

    expect(sent.slice(-2)[0].text).toBe("GIF https://example.com/1.gif");
    expect(last()).toContain("<b>w1</b>\n🔄 Cualquier día\nQuedan 2 por revisar");
    await press("approve:1");
    await press("reject:2");
    expect(last()).toContain("No queda nada por revisar");
    expect(listQueue().map(({ defId, status }) => [defId, status])).toEqual([
      [3, "approved"],
      [4, "skipped"],
      [1, "approved"],
      [2, "rejected"],
    ]);
  });

  it("warns when every option for a date has been rejected", async () => {
    await startReview(client, CHAT);
    await press("reject:3");
    await press("reject:4");
    expect(sent.some(({ text }) => text.includes("San Valentín se queda sin palabra"))).toBe(true);
    expect(last()).toContain("<b>w1</b>");
  });

  it("ignores a second tap on the same button", async () => {
    await startReview(client, CHAT);
    await press("approve:3");
    const count = sent.length;
    await press("approve:3");
    expect(sent).toHaveLength(count);
  });

  it("puts a GIF on the word on screen and shows it again", async () => {
    await startReview(client, CHAT);
    expect(await sendGif("file-1")).toBe(true);
    expect(getQueued(3)?.gif).toBe("file-1");
    expect(sent.slice(-2)[0].text).toBe("GIF file-1");
    await press("nogif:3");
    expect(getQueued(3)?.gif).toBeNull();
  });

  it("puts a GIF sent as a reply on that word, which must be approved again", async () => {
    await startReview(client, CHAT);
    const firstMessage = sent[0].id;
    await press("approve:3");
    await sendGif("file-2", firstMessage);
    expect(getQueued(3)).toMatchObject({ gif: "file-2", status: "pending" });
    expect(getQueued(1)?.gif).toBe("https://example.com/1.gif");

    await press("approve:3");
    expect(last()).toContain("<b>w1</b>");
  });

  it("does not send the word on screen again after changing an earlier one", async () => {
    await startReview(client, CHAT);
    await press("approve:3");
    const count = sent.length;
    await press("reject:4");
    expect(sent).toHaveLength(count);
  });

  it("changes nothing when there is no word for the GIF or it was already posted", async () => {
    await sendGif("file-3");
    expect(last()).toContain("No hay ninguna palabra en revisión");
    await startReview(client, CHAT);
    const message = sent[1].id;
    await saveSentChannelDef({ defId: 3, word: "w3" } as UdDefinition);
    await sendGif("file-3", message);
    expect(last()).toContain("ya se publicó");
    expect(listQueue().some(({ gif }) => gif === "file-3")).toBe(false);
  });

  it("uses links to a GIF only, leaving other text for the dictionary", async () => {
    await startReview(client, CHAT);
    const text = (value: string): Message => ({ chat: { id: CHAT }, text: value }) as Message;
    expect(await handleReviewGif(client, text("yeet"))).toBe(false);
    expect(await handleReviewGif(client, text("https://example.com/a"))).toBe(false);
    expect(await handleReviewGif(client, text("https://example.com/a.gif?x=1"))).toBe(true);
    expect(getQueued(3)?.gif).toBe("https://example.com/a.gif?x=1");
  });

  it("still offers the buttons when the GIF does not work, and drops deleted words", async () => {
    getById.mockResolvedValueOnce(undefined);
    sendDocument.mockRejectedValue(new Error("wrong file"));
    setStatus(4, "rejected");
    await startReview(client, CHAT);
    expect(getQueued(3)).toBeUndefined();
    expect(last()).toContain("El GIF no funciona: wrong file");
  });
});

describe("queueReport", () => {
  it("shows what will be posted each day and what is missing", () => {
    for (const id of [1, 2]) setStatus(id, "approved");
    getDatabase().db.exec("UPDATE wotd_queue SET date = '2026-12-31' WHERE def_id = 2");
    expect(queueReport("2026-12-30").split("\n")).toEqual([
      "🗓 <b>Próximas palabras</b>",
      "",
      "▫️ mié, 30 dic · <b>w1</b> 🎞",
      "⭐ jue, 31 dic · <b>w2</b>",
      "",
      "⚠️ <b>Días especiales sin palabra</b>",
      "dom, 14 feb · San Valentín: 2 por revisar",
      "",
      "📝 2 por revisar: /review",
      "<i>⭐ día especial · 🎞 con GIF</i>",
    ]);
  });

  it("marks the days left to UD before a later special day", () => {
    setStatus(3, "approved");
    const lines = queueReport("2027-02-11").split("\n");
    expect(lines[2]).toBe("▫️ jue, 11 feb · <i>desde aquí, las de UD</i>");
    expect(lines[3]).toBe("⭐ dom, 14 feb · <b>w3</b> · San Valentín");
  });
});
