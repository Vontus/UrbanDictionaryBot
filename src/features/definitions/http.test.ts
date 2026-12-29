import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fetchUd, isUdOutage, UD_ATTEMPTS, UdHttpError } from "./http";
import logger from "../../logger";

const fetchMock = vi.fn();
const url = new URL("https://api.example.com/v0/define?term=secret");

const response = (status: number, body = "", headers = {}): Response =>
  new Response(body, { status, headers });

/** Resolves to the call's result, or to the error it rejected with. */
async function settle(call: Promise<unknown>): Promise<unknown> {
  const result = call.catch((e: unknown) => e);
  await vi.runAllTimersAsync();
  return result;
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchUd", () => {
  it("recovers from a single 503", async () => {
    fetchMock.mockResolvedValueOnce(response(503)).mockResolvedValueOnce(response(200, "ok"));
    expect(await settle(fetchUd("UD API", url))).toBe("ok");
  });

  it("gives up with the status when the outage lasts", async () => {
    fetchMock.mockImplementation(async () => response(503));
    const error = await settle(fetchUd("UD API", url));
    expect(error).toMatchObject({ message: "UD API error: 503", status: 503 });
    expect(isUdOutage(error)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(UD_ATTEMPTS);
  });

  it.each([403, 404, 429])("does not retry a %d", async (status) => {
    fetchMock.mockResolvedValue(response(status));
    expect(await settle(fetchUd("UD API", url))).toBeInstanceOf(UdHttpError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry its own timeout", async () => {
    fetchMock.mockRejectedValue(new DOMException("aborted due to timeout", "TimeoutError"));
    expect(await settle(fetchUd("UD API", url))).toMatchObject({ name: "TimeoutError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("logs headers and body of a failure, but not the query or cookies", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    fetchMock.mockResolvedValue(
      response(403, "<h1>\n  Blocked</h1>", { server: "cdn", "set-cookie": "session=abc" }),
    );
    await settle(fetchUd("UD API", url));
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("cdn");
    expect(logged).toContain("<h1> Blocked</h1>");
    expect(logged).toContain("403");
    expect(logged).not.toContain("secret");
    expect(logged).not.toContain("abc");
  });
});
