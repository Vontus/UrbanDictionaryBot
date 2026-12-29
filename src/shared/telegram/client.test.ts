import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { REQUEST_ATTEMPTS, TelegramClient } from "./client";

const fetchMock = vi.fn();
const client = new TelegramClient("token");

const fetchFailed = (cause: object): Error =>
  Object.assign(new TypeError("fetch failed"), { cause });

const connectError = (code: string): Error =>
  Object.assign(new Error(`connect ${code}`), { code, syscall: "connect" });

// What Node reports when both the IPv4 and the IPv6 address fail.
const connectFailed = (): Error =>
  fetchFailed(
    Object.assign(new Error(""), {
      code: "ETIMEDOUT",
      errors: [connectError("ETIMEDOUT"), connectError("ENETUNREACH")],
    }),
  );

const connectionReset = (): Error =>
  fetchFailed(
    Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", syscall: "read" }),
  );

const reply = (body: object): { json: () => Promise<object> } => ({
  json: () => Promise.resolve(body),
});
const ok = reply({ ok: true, result: true });
const notModified = reply({
  ok: false,
  description: "Bad Request: message is not modified: same content",
});

/** Resolves to the call's result, or to the error it rejected with. */
async function settle(call: Promise<unknown>): Promise<unknown> {
  const result = call.catch((e: unknown) => e);
  await vi.runAllTimersAsync();
  return result;
}

const edit = (): Promise<unknown> => client.editMessageText("hi", { chat_id: 1, message_id: 2 });

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("TelegramClient retries", () => {
  it("resends a message if the connection was never established", async () => {
    fetchMock.mockRejectedValueOnce(connectFailed()).mockResolvedValue(ok);
    expect(await settle(client.sendMessage(1, "hi"))).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not resend a message that Telegram may have received", async () => {
    const error = connectionReset();
    fetchMock.mockRejectedValue(error);
    expect(await settle(client.sendMessage(1, "hi"))).toBe(error);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["editMessageText", edit],
    ["answerInlineQuery", () => client.answerInlineQuery("1", [])],
    ["answerCallbackQuery", () => client.answerCallbackQuery("1")],
  ])("retries %s after a connection reset", async (_name, call) => {
    fetchMock.mockRejectedValueOnce(connectionReset()).mockResolvedValue(ok);
    expect(await settle(call())).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("treats 'not modified' as success, e.g. after a double tap", async () => {
    fetchMock.mockResolvedValue(notModified);
    expect(await settle(edit())).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("still rejects other edit errors", async () => {
    fetchMock.mockResolvedValue(reply({ ok: false, description: "Bad Request: chat not found" }));
    expect(await settle(edit())).toBeInstanceOf(Error);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gives up with the last error", async () => {
    const error = connectFailed();
    fetchMock.mockRejectedValue(error);
    expect(await settle(client.sendMessage(1, "hi"))).toBe(error);
    expect(fetchMock).toHaveBeenCalledTimes(REQUEST_ATTEMPTS);
  });

  it("sets a timeout and does not retry when it expires", async () => {
    fetchMock.mockRejectedValue(new DOMException("aborted due to timeout", "TimeoutError"));
    expect(await settle(edit())).toMatchObject({ name: "TimeoutError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });
});
