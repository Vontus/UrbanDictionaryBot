import logger from "../logger";

interface ErrorLike {
  name?: string;
  message?: string;
  code?: string;
  cause?: unknown;
  syscall?: string;
  errors?: unknown[];
}

// Telegram-side outages and network blips are expected and recoverable, so
// callers retry them instead of reporting them as bugs. See issue #56.
const TRANSIENT_ERROR_PATTERNS = [
  /Bad Gateway/i,
  /Gateway Timeout/i,
  /Service Unavailable/i,
  /timed? ?out/i,
  /ECONNRESET/i,
  /ECONNREFUSED/i,
  /ENOTFOUND/i,
  /EAI_AGAIN/i,
  /UND_ERR_SOCKET/i,
  /network/i,
  /fetch failed/i,
  /aborted/i,
];

/** The error followed by its nested causes (bounded, in case of a cycle). */
function errorChain(error: unknown): ErrorLike[] {
  const chain: ErrorLike[] = [];
  let current = error;
  while (current != null && chain.length < 5) {
    const item: ErrorLike =
      typeof current === "object" ? current : { message: String(current) };
    chain.push(item);
    current = item.cause;
  }
  return chain;
}

// fetch() hides the real reason in `error.cause`, and that cause may only have
// a `code` (e.g. an AggregateError with an empty message), so check both.
export const isTransientError = (error: unknown): boolean =>
  errorChain(error).some(
    ({ name, message, code }) =>
      name === "AbortError" ||
      name === "TimeoutError" ||
      TRANSIENT_ERROR_PATTERNS.some((p) => p.test(`${code ?? ""} ${message ?? ""}`)),
  );

/**
 * True if the connection was never established, so the server cannot have seen
 * the request and repeating it is always safe. When a host has several
 * addresses, Node reports one error per address in an AggregateError.
 */
export function isConnectError(error: unknown): boolean {
  return errorChain(error).some(
    ({ code, syscall, errors }) =>
      code === "UND_ERR_CONNECT_TIMEOUT" ||
      syscall === "connect" ||
      syscall === "getaddrinfo" ||
      (Array.isArray(errors) && errors.length > 0 && errors.every(isConnectError)),
  );
}

/** One-line description including the causes, e.g. "fetch failed (ECONNRESET)". */
export function describeError(error: unknown): string {
  const [head, ...causes] = errorChain(error);
  const message = head?.message || head?.code || head?.name || "Unknown error";
  const reasons = causes.map((c) => c.code || c.message).filter(Boolean);
  return reasons.length > 0 ? `${message} (${reasons.join(", ")})` : message;
}

export const MAX_ATTEMPTS = 6;
const BASE_DELAY_MS = 5000;

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  shouldRetry?: (error: unknown) => boolean;
}

/**
 * Runs `operation`, retrying with exponential backoff (by default transient
 * errors, after 5s, 10s, 20s, 40s, 80s). Rethrows other errors immediately and
 * the last error once attempts run out.
 */
export async function withRetry<T>(
  name: string,
  operation: (attempt: number) => Promise<T>,
  {
    maxAttempts = MAX_ATTEMPTS,
    baseDelayMs = BASE_DELAY_MS,
    shouldRetry = isTransientError,
  }: RetryOptions = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation(attempt);
    } catch (error) {
      if (attempt >= maxAttempts || !shouldRetry(error)) throw error;
      const delay = baseDelayMs * 2 ** (attempt - 1) + Math.floor(Math.random() * Math.min(baseDelayMs, 1000));
      logger.warn(
        `${name}: attempt ${attempt}/${maxAttempts} failed, retrying in ${delay}ms: ${describeError(error)}`,
      );
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}
