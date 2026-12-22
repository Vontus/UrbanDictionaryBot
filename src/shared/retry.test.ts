import { describe, it, expect } from "vitest";
import { describeError, isTransientError } from "./retry";

describe("isTransientError", () => {
  it.each([
    "getUpdates failed: Bad Gateway",
    "getUpdates failed: Gateway Timeout",
    "getUpdates failed: Service Unavailable",
    "request timed out",
    "fetch failed",
    "read ECONNRESET",
    "connect ECONNREFUSED 1.2.3.4",
    "getaddrinfo ENOTFOUND api.telegram.org",
    "getaddrinfo EAI_AGAIN api.telegram.org",
    "The operation was aborted",
  ])("classifies %j as transient", (message) => {
    expect(isTransientError(new Error(message))).toBe(true);
  });

  it("classifies AbortError / TimeoutError by name", () => {
    const abort = new Error("aborted");
    abort.name = "AbortError";
    const timeout = new Error("timeout");
    timeout.name = "TimeoutError";
    expect(isTransientError(abort)).toBe(true);
    expect(isTransientError(timeout)).toBe(true);
  });

  it("does not classify auth/logic errors as transient", () => {
    expect(isTransientError(new Error("getUpdates failed: Unauthorized"))).toBe(false);
    expect(isTransientError(new Error("Bad Request: chat not found"))).toBe(false);
  });

  it("looks into error.cause, by message or by code", () => {
    const socket = Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" });
    const noMessage = Object.assign(new Error(""), { code: "ETIMEDOUT" });
    expect(isTransientError(Object.assign(new Error("terminated"), { cause: socket }))).toBe(true);
    expect(isTransientError(Object.assign(new Error("x"), { cause: noMessage }))).toBe(true);
    expect(isTransientError(Object.assign(new Error("x"), { cause: new Error("y") }))).toBe(false);
  });

  it("tolerates cyclic causes and non-Error values", () => {
    const cyclic: Error & { cause?: unknown } = new Error("x");
    cyclic.cause = cyclic;
    expect(isTransientError(cyclic)).toBe(false);
    expect(isTransientError(undefined)).toBe(false);
    expect(isTransientError("fetch failed")).toBe(true);
  });
});

describe("describeError", () => {
  it("includes the cause code", () => {
    const cause = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
    const error = Object.assign(new TypeError("fetch failed"), { cause });
    expect(describeError(error)).toBe("fetch failed (ECONNRESET)");
  });

  it("never throws on odd values", () => {
    expect(describeError(null)).toBe("Unknown error");
    expect(describeError("boom")).toBe("boom");
  });
});
