import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const getById = vi.hoisted(() => vi.fn());
vi.mock("../definitions/api", () => ({ default: { getById } }));

import { handleReviewButton, handleReviewGif, handleReviewReply, startNews, startReview } from "./review";
import { addToQueue, getQueued, listQueue, saveVotes, setStatus } from "./queue";
import { queueReport, queueScreen, supplyWarning } from "./queue-report";
import { saveSentChannelDef } from "./store";
import { getDatabase } from "../../database";
import { UdDefinition } from "../definitions/definition";
import type { TelegramClient } from "../../shared/telegram/client";
import type { CallbackQuery, Message } from "../../shared/telegram/types";

const CHAT = 99;
let nextId = 1;
/** Everything sent to the chat, as "text" or "GIF <gif>". */
let sent: { id: number; text: string }[];
/** Ids of the messages still in the chat. */
let screen: number[];
const send = async (_chat: unknown, text: string): Promise<{ message_id: number }> => {
  sent.push({ id: nextId, text });
  screen.push(nextId);
  return { message_id: nextId++ };
};
const sendDocument = vi.fn();
const deleteMessages = vi.fn();
const editMessageText = vi.fn();
const answerCallbackQuery = vi.fn();
const client = {
  sendMessage: send,
  sendDocument,
  deleteMessages,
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
/** A message from the user, which also takes up space in the chat. */
const fromUser = (fields: object): Message => {
  screen.push(nextId);
  return { message_id: nextId++, chat: { id: CHAT }, ...fields } as unknown as Message;
};
const start = (): Promise<void> => startReview(client, CHAT);
const sendGif = (fileId: string): Promise<boolean> =>
  handleReviewGif(client, fromUser({ animation: { file_id: fileId } }));
const statusOf = (defId: number): string | undefined => getQueued(defId)?.status;

const date = "2027-02-14";
const word = (defId: number): { defId: number; word: string } => ({ defId, word: `w${defId}` });

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 30, 12), toFake: ["Date"] });
  getDatabase().db.exec(
    "DELETE FROM wotd_queue; DELETE FROM sent_defs; DELETE FROM wotd_review_messages",
  );
  sent = [];
  screen = [];
  vi.resetAllMocks();
  sendDocument.mockImplementation((chat, gif: string) => send(chat, `GIF ${gif}`));
  deleteMessages.mockImplementation(async (_chat, ids: number[]) => {
    screen = screen.filter((id) => !ids.includes(id));
  });
  getById.mockImplementation(
    async (defid: number) => new UdDefinition({ defid, word: `w${defid}`, definition: "d", example: "e" }),
  );
  const problems = await addToQueue([
    { ...word(1), gif: "https://example.com/1.gif" },
    word(2),
    { ...word(3), date, occasion: "Valentine's Day" },
    { ...word(4), date, occasion: "Valentine's Day" },
  ]);
  expect(problems).toEqual([]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("WOTD review", () => {
  // The special day is today, so its options come first.
  beforeEach(() => {
    getDatabase().db.exec("UPDATE wotd_queue SET date = '2026-12-30' WHERE date IS NOT NULL");
  });

  it("goes through the special days first, then the rest, skipping spare options", async () => {
    await start();
    expect(sent[0].text).toContain("#WordOfTheDay");
    expect(last()).toContain(
      "<b>w3</b>\n\n<b>⭐ Special day</b>\nValentine's Day\n\n📅 Would go out on Wed 30 Dec\n\n🔢 Option 1 of 2",
    );

    await press("show:4");
    expect(last()).toContain("<b>w4</b>");
    expect(last()).toContain("Option 2 of 2");
    await press("show:3");
    await press("approve:3");
    expect(statusOf(4)).toBe("skipped");

    expect(sent.slice(-2)[0].text).toBe("GIF https://example.com/1.gif");
    expect(last()).toContain("<b>w1</b>\n\n<b>🔄 Any day</b>\n\n📅 Would go out on Thu 31 Dec\n\n📝 2 left to review");
    await press("approve:1");
    await press("reject:2");
    expect(last()).toContain("Nothing left to review");
    expect(listQueue().map(({ defId, status }) => [defId, status])).toEqual([
      [3, "approved"],
      [4, "skipped"],
      [1, "approved"],
      [2, "rejected"],
    ]);
  });

  it("warns when every option for a date has been rejected", async () => {
    await start();
    await press("none:3");
    expect([statusOf(3), statusOf(4)]).toEqual(["rejected", "rejected"]);
    expect(sent.some(({ text }) => text.includes("Valentine's Day is left without"))).toBe(true);
    expect(last()).toContain("<b>w1</b>");
    await press("back:3");
    expect(last()).toContain("Option 1 of 2");
  });

  it("keeps only the word on screen in the chat", async () => {
    await start();
    expect(screen).toHaveLength(2);
    await sendGif("file-1");
    expect(screen).toEqual(sent.slice(-3).map(({ id }) => id));
    await press("approve:3");
    expect(screen).toEqual(sent.slice(-3).map(({ id }) => id));
    await press("reject:1");
    await press("reject:2");
    // The question about the last word and the final notice.
    expect(screen).toEqual(sent.slice(-2).map(({ id }) => id));
    await start();
    expect(screen).toHaveLength(1);
  });

  it("keeps the old messages if the next word cannot be shown, and /review goes on", async () => {
    await start();
    const before = screen;
    getById.mockRejectedValueOnce(new Error("UD down"));
    await expect(press("approve:3")).rejects.toThrow("UD down");
    expect(screen).toEqual(before);
    await start();
    expect(last()).toContain("<b>w1</b>");
    expect(screen).toHaveLength(3);
  });

  it("goes on when old messages cannot be deleted", async () => {
    await start();
    deleteMessages.mockRejectedValue(new Error("message can't be deleted"));
    await press("approve:3");
    expect(last()).toContain("<b>w1</b>");
  });

  it("ignores quick extra taps", async () => {
    await start();
    await Promise.all([press("approve:3"), press("approve:3"), press("reject:3")]);
    expect(statusOf(3)).toBe("approved");
    expect(last()).toContain("<b>w1</b>");
    expect(screen).toHaveLength(3);
  });

  it("goes back through the decisions, one by one", async () => {
    await start();
    await press("approve:3");
    await press("reject:1");
    await press("back:1");
    expect(last()).toContain("<b>w1</b>");
    await press("back:3");
    expect(last()).toContain("<b>w3</b>");
    expect([1, 2, 3, 4].map(statusOf)).toEqual(Array(4).fill("pending"));
  });

  it("puts a GIF on the word on screen and shows it again", async () => {
    await start();
    expect(await sendGif("file-1")).toBe(true);
    expect(getQueued(3)?.gif).toBe("file-1");
    expect(sent.slice(-2)[0].text).toBe("GIF file-1");
    await press("nogif:3");
    expect(getQueued(3)?.gif).toBeNull();
  });

  it("changes nothing when there is no word for the GIF or it was already posted", async () => {
    await sendGif("file-3");
    expect(last()).toContain("There is no word on screen");
    await start();
    await saveSentChannelDef({ defId: 3, word: "w3" } as UdDefinition);
    await sendGif("file-3");
    expect(last()).toContain("There is no word on screen");
    expect(listQueue().some(({ gif }) => gif === "file-3")).toBe(false);
  });

  it("uses links to a GIF only, leaving other text for the dictionary", async () => {
    await start();
    const text = (value: string): Message => fromUser({ text: value });
    expect(await handleReviewGif(client, text("yeet"))).toBe(false);
    expect(await handleReviewGif(client, text("https://example.com/a"))).toBe(false);
    expect(await handleReviewGif(client, text("https://example.com/a.gif?x=1"))).toBe(true);
    expect(getQueued(3)?.gif).toBe("https://example.com/a.gif?x=1");
  });

  it("still offers the buttons when the GIF does not work, and drops deleted words", async () => {
    getById.mockResolvedValueOnce(undefined);
    sendDocument.mockRejectedValue(new Error("wrong file"));
    setStatus(4, "rejected");
    await start();
    expect(getQueued(3)).toBeUndefined();
    expect(last()).toContain("The GIF does not work: wrong file");
  });
});

describe("review order", () => {
  it("covers the days in order, whatever the kind of word", async () => {
    getDatabase().db.exec("UPDATE wotd_queue SET date = '2026-12-31' WHERE date IS NOT NULL");
    await addToQueue([word(5)]);
    await start();
    expect(last()).toContain("<b>w1</b>\n\n<b>🔄 Any day</b>\n\n📅 Would go out on Wed 30 Dec");
    await press("approve:1");
    expect(last()).toContain("<b>w3</b>\n\n<b>⭐ Special day</b>\nValentine's Day\n\n📅 Would go out on Thu 31 Dec");
    await press("approve:3");
    expect(last()).toContain("<b>w2</b>\n\n<b>🔄 Any day</b>\n\n📅 Would go out on Fri 1 Jan");
    await press("reject:2");
    expect(last()).toContain("<b>w5</b>\n\n<b>🔄 Any day</b>\n\n📅 Would go out on Fri 1 Jan");
  });

  it("skips the days left to UD when only later special days are pending", async () => {
    setStatus(1, "rejected");
    setStatus(2, "rejected");
    await start();
    expect(last()).toContain("<b>w3</b>\n\n<b>⭐ Special day</b>\nValentine's Day\n\n📅 Would go out on Sun 14 Feb");
  });

  it("goes to a more urgent day instead of resuming a later one", async () => {
    setStatus(1, "approved");
    setStatus(2, "approved");
    await start();
    expect(last()).toContain("<b>w3</b>");
    setStatus(1, "pending");
    await start();
    expect(last()).toContain("<b>w1</b>");
  });

  it("leaves a word for later without rejecting it", async () => {
    await start();
    await press("later:1");
    expect(last()).toContain("<b>w2</b>\n\n<b>🔄 Any day</b>\n\n📅 Would go out on Wed 30 Dec");
    await press("approve:2");
    expect(last()).toContain("<b>w1</b>\n\n<b>🔄 Any day</b>\n\n📅 Would go out on Thu 31 Dec");
  });
});

describe("reasons for rejecting", () => {
  /** Rejects w1, the first word without a date, and returns the question. */
  const rejectFirst = async (): Promise<{ id: number; text: string }> => {
    await start();
    sent = [];
    await press("reject:1");
    return sent[0];
  };
  const reply = (message_id: number, text: string): Promise<boolean> =>
    handleReviewReply(client, fromUser({ text, reply_to_message: { message_id } }));
  const reasonOf = (defId: number): string | null | undefined => getQueued(defId)?.reason;

  it("asks above the next word, and goes on without an answer", async () => {
    const question = await rejectFirst();
    expect(question.text).toContain("Rejected “w1”. Why?");
    expect(last()).toContain("<b>w2</b>");
    await press("approve:2");
    expect(screen).not.toContain(question.id);
    expect(getQueued(1)).toMatchObject({ status: "rejected", reason: null });
    expect(sent.filter(({ text }) => text.includes("Why?"))).toHaveLength(1);
  });

  it("takes a button and a reply, and stays on the next word", async () => {
    const question = await rejectFirst();
    await press("seen:1");
    expect(reasonOf(1)).toBe("Seen it");
    expect(await reply(question.id, "chiste <viejo>")).toBe(true);
    expect(reasonOf(1)).toBe("Seen it: chiste <viejo>");
    expect(editMessageText.mock.lastCall?.[0]).toContain("Seen it: chiste &lt;viejo&gt;");
    await press("approve:2");
    expect(statusOf(2)).toBe("approved");
    expect(screen).toHaveLength(sent.filter(({ id }) => screen.includes(id)).length);
  });

  it("applies to every option rejected at once, and is lost on going back", async () => {
    await press("open:3");
    await press("none:3");
    await press("dull:3");
    expect([reasonOf(3), reasonOf(4), reasonOf(1)]).toEqual(["Not funny", "Not funny", null]);
    await press("back:3");
    expect([reasonOf(3), reasonOf(4)]).toEqual([null, null]);
  });

  it("ignores texts that do not answer the question", async () => {
    const question = await rejectFirst();
    expect(await handleReviewReply(client, fromUser({ text: "yeet" }))).toBe(false);
    expect(await reply(sent[sent.length - 1].id, "yeet")).toBe(false);
    expect(await reply(question.id, "/queue")).toBe(false);
    expect(reasonOf(1)).toBeNull();
  });
});

describe("votes", () => {
  it("are in the review, but not in the word as posted", async () => {
    expect(saveVotes([{ defId: 3, up: 100, down: 20 }])).toEqual([]);
    setStatus(3, "approved");
    await press("open:3");
    expect(sent[0].text).toMatch(/#WordOfTheDay$/);
    expect(sent[0].text).not.toContain("👍");
    expect(last()).toContain("👍 100 · 👎 20");
  });

  it("are left out when unknown", async () => {
    await start();
    expect(sent.map(({ text }) => text).join()).not.toContain("👍");
  });
});

describe("current topics", () => {
  const news = (): Promise<void> => startNews(client, CHAT);
  const today = "2026-12-30";
  beforeEach(async () => {
    const current = { expires: today, occasion: "Elections & co" };
    expect(await addToQueue([{ ...word(6), ...current }, { ...word(7), ...current }])).toEqual([]);
  });

  it("are left out of /review, which goes on with the other words", async () => {
    await news();
    await start();
    expect(last()).toContain("<b>w1</b>");
    expect(last()).toContain("4 left to review");
    await press("approve:1");
    expect(last()).toContain("<b>w2</b>");
  });

  it("replace the planned word, which waits for another day", async () => {
    setStatus(1, "approved");
    await news();
    expect(last()).toContain(
      "<b>w6</b>\n\n<b>📰 Current topic</b>\nElections &amp; co\n\n📅 Would go out today instead of <b>w1</b>\n\n🔢 Option 1 of 2",
    );
    await press("show:7");
    expect(last()).toContain("Option 2 of 2");
    await press("approve:7");
    expect(last()).toBe("✅ <b>w7</b> goes out today");
    expect(statusOf(6)).toBe("skipped");
    expect(queueReport(today).match(/w\d/g)).toEqual(["w7", "w1"]);

    await press("back:7");
    expect(last()).toContain("<b>w7</b>");
    expect(statusOf(6)).toBe("pending");
  });

  it("keep the planned word if none is chosen", async () => {
    setStatus(1, "approved");
    await news();
    await press("none:6");
    expect([statusOf(6), statusOf(7)]).toEqual(["rejected", "rejected"]);
    expect(last()).toBe("📰 No current topics to choose. <b>w1</b> goes out today");
  });

  it("warn when the special word of the day would be lost, and give it back", async () => {
    getDatabase().db.exec("UPDATE wotd_queue SET date = '2026-12-30' WHERE def_id = 3");
    setStatus(3, "approved");
    await news();
    expect(last()).toContain("instead of <b>w3</b>\n⚠️ <b>w3</b> would not be posted any other day");
    await press("approve:6");
    expect(queueReport(today)).toContain("📰 Wed 30 Dec · <b>w6</b>");
    await press("open:6");
    await press("reject:6");
    expect(last()).toContain("<b>w7</b>");
    expect(queueReport(today)).toContain("⭐ Wed 30 Dec · <b>w3</b>");
  });

  it("have their own warning, only until they expire", async () => {
    expect(supplyWarning(today)).toContain("📰 2 about current topics to post today: /news");
    expect(supplyWarning(today)).toContain("4 waiting for your /review");
    vi.setSystemTime(new Date(2026, 11, 31, 12));
    expect(supplyWarning("2026-12-31")).not.toContain("current topics");
    await news();
    expect(last()).toBe("📰 No current topics to choose. One of UD's picks goes out today");
  });
});

describe("changing approved words", () => {
  beforeEach(() => {
    [1, 2, 3].forEach((id) => setStatus(id, "approved"));
  });

  it("numbers the words on the list and opens them", async () => {
    const { text, reply_markup } = queueScreen("2026-12-30", true);
    expect(text).toContain("1. ▫️ Wed 30 Dec · <b>w1</b>");
    expect(text).toContain("3. ⭐ Sun 14 Feb");
    expect(reply_markup.inline_keyboard[0].map((b) => `${b.text}=${b.callback_data}`)).toEqual([
      "1=wotd:open:1",
      "2=wotd:open:2",
      "3=wotd:open:3",
    ]);
    await press("open:2");
    expect(last()).toContain("✅ Already approved\n📅 Goes out on Thu 31 Dec");
  });

  it("keeps the word approved while its GIF changes, and closes it", async () => {
    await press("open:2");
    await sendGif("file-9");
    expect(getQueued(2)).toMatchObject({ gif: "file-9", status: "approved" });
    await press("close:2");
    expect(statusOf(2)).toBe("approved");
    expect(screen).toEqual([]);
  });

  it("withdraws a word, offering the other options of its day", async () => {
    await press("open:3");
    await press("reject:3");
    expect(statusOf(3)).toBe("rejected");
    expect(last()).toContain("“w3” will not be posted");
    expect(last()).toContain("<b>w4</b>\n\n<b>⭐ Special day</b>");
  });

  it("switches between the list and the buttons on the same message", async () => {
    await press("edit:0");
    expect(editMessageText.mock.lastCall?.[0]).toContain("1. ▫️");
    await press("list:0");
    expect(editMessageText.mock.lastCall?.[0]).not.toContain("1. ▫️");
  });
});

describe("queueReport", () => {
  it("shows what will be posted each day and what is missing", () => {
    for (const id of [1, 2]) setStatus(id, "approved");
    getDatabase().db.exec("UPDATE wotd_queue SET date = '2026-12-31' WHERE def_id = 2");
    expect(queueReport("2026-12-30").split("\n")).toEqual([
      "🗓 <b>Upcoming words</b>",
      "",
      "⏳ Our words last until <b>Thu 31 Dec</b>",
      "⭐ Last special day: <b>Thu 31 Dec</b>",
      "",
      "▫️ Wed 30 Dec · <b>w1</b> 🎞",
      "⭐ Thu 31 Dec · <b>w2</b>",
      "",
      "⚠️ <b>Special days without a word</b>",
      "Sun 14 Feb · Valentine's Day: 2 to review",
      "",
      "📝 2 to review: /review",
      "<i>⭐ special day · 📰 current topic · 🎞 has a GIF</i>",
    ]);
  });

  it("marks the days left to UD before a later special day", () => {
    setStatus(3, "approved");
    const lines = queueReport("2027-02-11").split("\n").slice(2);
    expect(lines[0]).toBe("⭐ Last special day: <b>Sun 14 Feb</b>");
    expect(lines[2]).toBe("▫️ Thu 11 Feb · <i>UD picks from here</i>");
    expect(lines[3]).toBe("⭐ Sun 14 Feb · <b>w3</b> · Valentine's Day");
  });
});

describe("supplyWarning", () => {
  const approve = (...ids: number[]): void => ids.forEach((id) => setStatus(id, "approved"));

  it("warns from a week before the last special day", () => {
    approve(1, 2, 3);
    getDatabase().db.exec("UPDATE wotd_queue SET status = 'rejected' WHERE status = 'pending'");
    // Two undated words: the 7th and 8th of February.
    expect(supplyWarning("2027-02-06")).not.toContain("special");
    expect(supplyWarning("2027-02-07")?.split("\n")).toEqual([
      "⏳ Our words run out after Mon 8 Feb",
      "⭐ There are no special days ready after Sun 14 Feb",
      "📝 Time for a new batch",
    ]);
  });

  it("says nothing while there are words for more than a week", async () => {
    await addToQueue([10, 11, 12, 13, 14, 15, 16].map(word));
    approve(1, 2, 3, 10, 11, 12, 13, 14, 15);
    expect(supplyWarning("2027-01-01")).toContain("run out after Fri 8 Jan");
    approve(16);
    expect(supplyWarning("2027-01-01")).toBeNull();
  });

  it("mentions the words waiting for review", () => {
    expect(supplyWarning("2027-01-01")?.split("\n")).toEqual([
      "⏳ There are no words of ours for the next post",
      "⭐ There are no special days ready",
      "📝 4 waiting for your /review",
    ]);
  });
});
