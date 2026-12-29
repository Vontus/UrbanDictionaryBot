import type { InlineKeyboardButton } from "../../shared/telegram/types";

/** Never found in definition buttons, whose data is base64. */
const PREFIX = "wotd:";

/** Why a word is rejected. Alternatively, the admin can write it. */
export const REASONS = {
  seen: "🥱 Seen it",
  dull: "😐 Not funny",
  unclear: "🤔 Don't get it",
  much: "🚫 Too much",
};

type Reason = keyof typeof REASONS;

export const isReason = (action: string): action is Reason => action in REASONS;

export type Action =
  | "approve"
  | "reject"
  | "none"
  | "later"
  | "show"
  | "nogif"
  | "back"
  | "close"
  | Reason
  // On the list of /queue.
  | "edit"
  | "list"
  | "open";

export const reviewButton = (text: string, action: Action, defId = 0): InlineKeyboardButton => ({
  text,
  callback_data: `${PREFIX}${action}:${defId}`,
});

export const isReviewButton = (data: string | undefined): boolean =>
  data?.startsWith(PREFIX) ?? false;

export function parseReviewButton(data = ""): { action: string; defId: number } {
  const [action, defId] = data.slice(PREFIX.length).split(":");
  return { action, defId: Number(defId) };
}
