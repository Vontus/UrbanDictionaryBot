import logger from "../../logger";
import { describeError, isTransientError, withRetry } from "../../shared/retry";

// Someone is waiting for the answer, so retry only once and quickly.
export const UD_ATTEMPTS = 2;
const RETRY_DELAY_MS = 500;
const TIMEOUT_MS = 10000;
const MAX_LOGGED_BODY = 300;

export class UdHttpError extends Error {
  constructor(
    source: string,
    readonly status: number,
  ) {
    super(`${source} error: ${status}`);
  }
}

/** True if Urban Dictionary is failing or unreachable, so trying later may work. */
export const isUdOutage = (error: unknown): boolean =>
  error instanceof UdHttpError ? error.status >= 500 : isTransientError(error);

// Our own timeout is not retried: the user has already waited long enough.
const canRetry = (error: unknown): boolean =>
  isUdOutage(error) && (error as Error).name !== "TimeoutError";

/** Fetches an Urban Dictionary URL as text, retrying brief outages. */
export function fetchUd(source: string, url: URL): Promise<string> {
  return withRetry(source, () => request(source, url), {
    maxAttempts: UD_ATTEMPTS,
    baseDelayMs: RETRY_DELAY_MS,
    shouldRetry: canRetry,
  });
}

async function request(source: string, url: URL): Promise<string> {
  // Without the query, which holds what the user typed.
  const target = `${source} ${url.origin}${url.pathname}`;
  const start = Date.now();
  let res: Response;
  let body: string;
  try {
    res = await fetch(url.toString(), { signal: AbortSignal.timeout(TIMEOUT_MS) });
    body = await res.text();
  } catch (error) {
    logger.warn("%s failed after %dms: %s", target, Date.now() - start, describeError(error));
    throw error;
  }
  const elapsed = Date.now() - start;
  if (!res.ok) {
    // Headers and body tell an outage from a block, and which server answered.
    const headers = Object.fromEntries(res.headers);
    delete headers["set-cookie"];
    logger.warn(
      "%s returned %d after %dms, headers: %s, body: %s",
      target,
      res.status,
      elapsed,
      JSON.stringify(headers),
      JSON.stringify(body.replace(/\s+/g, " ").slice(0, MAX_LOGGED_BODY)),
    );
    throw new UdHttpError(source, res.status);
  }
  logger.debug("%s returned %d after %dms", target, res.status, elapsed);
  return body;
}
