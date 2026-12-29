import Debug from "debug";
import { getLogId } from "./shared/log-context";

type Log = (message: string, ...args: unknown[]) => void;

// Prefixes the id of the update being handled, so that lines from updates
// handled at the same time can be told apart.
const withLogId =
  (target: Debug.Debugger): Log =>
  (message, ...args) => {
    const id = getLogId();
    target(id != null ? `[${id}] ${message}` : message, ...args);
  };

const log = Debug("udbot");

export default {
  log: withLogId(log),
  debug: withLogId(log.extend("debug")),
  warn: withLogId(log.extend("warn")),
  error: withLogId(log.extend("error")),
  info: withLogId(log.extend("info")),
};
