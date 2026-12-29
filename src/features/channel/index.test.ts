import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  jobs: new Map<string, () => Promise<void>>(),
  config: {
    logChatId: "log" as string | undefined,
    channelId: "channel",
    channelPostTime: "post-time",
    wotdAnnouncementTime: "preview-time",
  },
  getWotds: vi.fn(),
  getShortestUnsentDef: vi.fn(),
  saveSentChannelDef: vi.fn(),
  getById: vi.fn(),
  getCandidates: vi.fn(),
  removeFromQueue: vi.fn(),
  supplyWarning: vi.fn(),
  listPending: vi.fn(),
}));

vi.mock("croner", () => ({
  Cron: class {
    constructor(
      private time: string,
      job?: () => Promise<void>,
    ) {
      if (time === "invalid") throw new TypeError("CronPattern: invalid");
      if (job != null) mocks.jobs.set(time, job);
    }
    nextRun(): Date | null {
      return this.time === "post-time" ? new Date(2026, 11, 31, 20) : null;
    }
  },
}));
vi.mock("../../config", async () => {
  const actual = await vi.importActual<object>("../../config");
  return {
    ...actual,
    get logChatId() {
      return mocks.config.logChatId;
    },
    get channelId() {
      return mocks.config.channelId;
    },
    get channelPostTime() {
      return mocks.config.channelPostTime;
    },
    get wotdAnnouncementTime() {
      return mocks.config.wotdAnnouncementTime;
    },
  };
});
vi.mock("../definitions/scraper", () => ({ getWotds: mocks.getWotds }));
vi.mock("../definitions/api", () => ({ default: { getById: mocks.getById } }));
vi.mock("./queue", () => ({
  getCandidates: mocks.getCandidates,
  removeFromQueue: mocks.removeFromQueue,
  listPending: mocks.listPending,
}));
vi.mock("./queue-report", () => ({ supplyWarning: mocks.supplyWarning }));
vi.mock("./store", () => ({
  getShortestUnsentDef: mocks.getShortestUnsentDef,
  saveSentChannelDef: mocks.saveSentChannelDef,
}));
vi.mock("../definitions/templates", () => ({
  default: { definition: ({ word }: { word: string }) => `definition of ${word}` },
}));

import { init } from ".";
import { MAX_ATTEMPTS } from "../../shared/retry";
import type { TelegramClient } from "../../shared/telegram/client";

// Same shape as a real undici failure: the code is only in `cause`.
const fetchFailed = (code = "ECONNRESET"): Error =>
  Object.assign(new TypeError("fetch failed"), {
    cause: Object.assign(new Error(""), { code }),
  });

const sendMessage = vi.fn();
const sendDocument = vi.fn();
const client = { sendMessage, sendDocument } as unknown as TelegramClient;

const messagesTo = (chatId: string): string[] =>
  sendMessage.mock.calls.filter((c) => c[0] === chatId).map((c) => c[1] as string);

/** Runs a captured cron job to completion; rejects if the job rejects. */
async function runJob(time: string): Promise<void> {
  const job = mocks.jobs.get(time);
  if (job === undefined) throw new Error(`No job scheduled at ${time}`);
  await Promise.all([job(), vi.runAllTimersAsync()]);
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  mocks.jobs.clear();
  mocks.config.logChatId = "log";
  mocks.config.channelPostTime = "post-time";
  mocks.config.wotdAnnouncementTime = "preview-time";
  mocks.getWotds.mockResolvedValue([]);
  mocks.getShortestUnsentDef.mockResolvedValue({ defId: 7, word: "yeet" });
  mocks.saveSentChannelDef.mockResolvedValue(undefined);
  mocks.getCandidates.mockReturnValue([]);
  mocks.supplyWarning.mockReturnValue(null);
  mocks.listPending.mockReturnValue([]);
  sendMessage.mockResolvedValue({});
  sendDocument.mockResolvedValue({});
});

afterEach(() => {
  vi.useRealTimers();
});

describe("scheduled WOTD", () => {
  it("retries a transient failure with growing delays and saves once confirmed", async () => {
    await init(client);
    const times: number[] = [];
    sendMessage.mockImplementation(() => {
      times.push(Date.now());
      expect(mocks.saveSentChannelDef).not.toHaveBeenCalled();
      return times.length < 3 ? Promise.reject(fetchFailed()) : Promise.resolve({});
    });

    await runJob("post-time");

    expect(messagesTo("channel")).toHaveLength(3);
    expect(messagesTo("log")).toHaveLength(0);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(5000);
    expect(times[2] - times[1]).toBeGreaterThanOrEqual(10000);
    expect(mocks.saveSentChannelDef).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ defId: 7, word: "yeet" }),
    );
  });

  it("gives up without saving or rejecting, even if the notice fails too", async () => {
    await init(client);
    sendMessage.mockRejectedValue(fetchFailed());

    await expect(runJob("post-time")).resolves.toBeUndefined();

    expect(messagesTo("channel")).toHaveLength(MAX_ATTEMPTS);
    expect(messagesTo("log")).toEqual(["WOTD channel post failed: fetch failed (ECONNRESET)"]);
    expect(mocks.saveSentChannelDef).not.toHaveBeenCalled();
    expect(sendDocument).not.toHaveBeenCalled();
  });

  it("does not retry non-transient errors", async () => {
    await init(client);
    sendMessage.mockRejectedValueOnce(
      new Error("Telegram API error on sendMessage: Bad Request: chat not found"),
    );

    await runJob("post-time");

    expect(messagesTo("channel")).toHaveLength(1);
    expect(messagesTo("log")[0]).toContain("chat not found");
    expect(mocks.saveSentChannelDef).not.toHaveBeenCalled();
  });

  it("keeps the word saved and does not resend it when the GIF fails", async () => {
    await init(client);
    mocks.getShortestUnsentDef.mockResolvedValue({ defId: 7, word: "yeet", gif: "http://gif" });
    sendDocument.mockRejectedValue(fetchFailed());

    await runJob("post-time");

    expect(messagesTo("channel")).toHaveLength(1);
    expect(sendDocument).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(mocks.saveSentChannelDef).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ defId: 7, word: "yeet" }),
    );
    expect(messagesTo("log")).toEqual(["WOTD GIF for 'yeet' failed: fetch failed (ECONNRESET)"]);
  });

  it("survives an outage in the 'No unsent WOTD found' branch of the preview", async () => {
    await init(client);
    mocks.getShortestUnsentDef.mockResolvedValue(undefined);
    sendMessage.mockRejectedValue(fetchFailed("ETIMEDOUT"));

    await expect(runJob("preview-time")).resolves.toBeUndefined();

    const sent = messagesTo("log");
    expect(sent.filter((m) => m === "No unsent WOTD found")).toHaveLength(MAX_ATTEMPTS);
    expect(sent).toHaveLength(MAX_ATTEMPTS + 1);
  });

  it("retries the scrape as well", async () => {
    await init(client);
    mocks.getWotds.mockRejectedValueOnce(fetchFailed());

    await runJob("post-time");

    expect(mocks.getWotds).toHaveBeenCalledTimes(2);
    expect(messagesTo("channel")).toHaveLength(1);
  });

  it("previews without saving", async () => {
    await init(client);
    await runJob("preview-time");

    expect(messagesTo("log")).toHaveLength(1);
    expect(mocks.saveSentChannelDef).not.toHaveBeenCalled();
  });
});

describe("queued WOTD", () => {
  const queued = (defId: number, gif: string | null = null): unknown => ({
    defId,
    word: `word${defId}`,
    date: null,
    gif,
  });

  beforeEach(() => {
    vi.setSystemTime(new Date(2026, 11, 30, 21));
    mocks.getCandidates.mockReturnValue([queued(1, "https://gif"), queued(2)]);
    mocks.getById.mockImplementation(async (defId: number) => ({ defId, word: `word${defId}` }));
  });

  it("posts the first one for today, then its GIF, without scraping", async () => {
    await init(client);
    await runJob("post-time");

    expect(mocks.getCandidates).toHaveBeenCalledWith("2026-12-30");
    expect(messagesTo("channel")).toEqual(["definition of word1\n\n#WordOfTheDay"]);
    expect(sendDocument).toHaveBeenCalledExactlyOnceWith("channel", "https://gif");
    expect(sendMessage.mock.invocationCallOrder[0]).toBeLessThan(
      sendDocument.mock.invocationCallOrder[0],
    );
    expect(mocks.saveSentChannelDef).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ defId: 1 }),
    );
    expect(mocks.getWotds).not.toHaveBeenCalled();
  });

  it("previews the word of the next post, not today's", async () => {
    await init(client);
    await runJob("preview-time");
    expect(mocks.getCandidates).toHaveBeenCalledWith("2026-12-31");
  });

  it("drops a definition deleted from UD and posts the next one", async () => {
    await init(client);
    mocks.getById.mockResolvedValueOnce(undefined);
    await runJob("post-time");

    expect(mocks.removeFromQueue).toHaveBeenCalledExactlyOnceWith(1);
    expect(messagesTo("log")[0]).toContain("'word1' (1) was deleted");
    expect(messagesTo("channel")[0]).toContain("word2");
  });

  it("falls back to the website during an API outage, keeping the queue", async () => {
    await init(client);
    mocks.getById.mockRejectedValue(fetchFailed());
    await runJob("post-time");

    expect(mocks.getById).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(mocks.removeFromQueue).not.toHaveBeenCalled();
    expect(messagesTo("channel")[0]).toContain("yeet");
  });

  it("reminds of words waiting for review, only for the next post", async () => {
    await init(client);
    mocks.listPending.mockReturnValue([{ date: "2027-01-01" }, { date: null }]);
    await runJob("preview-time");
    expect(messagesTo("log")).toHaveLength(1);
    mocks.listPending.mockReturnValue([{ date: "2026-12-31" }]);
    await runJob("preview-time");
    expect(messagesTo("log")[2]).toContain("words for 2026-12-31 waiting");
  });

  it("warns after the preview when words are running out", async () => {
    await init(client);
    mocks.supplyWarning.mockReturnValue("running out");
    await runJob("preview-time");
    expect(mocks.supplyWarning).toHaveBeenCalledWith("2026-12-31");
    expect(messagesTo("log")[1]).toBe("running out");
  });
});

describe("init", () => {
  it("does not reject when an ONSTART post fails", async () => {
    mocks.config.channelPostTime = "ONSTART";
    sendMessage.mockRejectedValue(fetchFailed());

    await expect(
      Promise.all([init(client), vi.runAllTimersAsync()]),
    ).resolves.toBeDefined();
    expect(messagesTo("channel")).toHaveLength(MAX_ATTEMPTS);
  });

  it("reports an invalid cron expression and still schedules the other job", async () => {
    mocks.config.wotdAnnouncementTime = "invalid";

    await init(client);

    expect(messagesTo("log")[0]).toContain("CronPattern: invalid");
    expect(mocks.jobs.has("post-time")).toBe(true);
  });
});
