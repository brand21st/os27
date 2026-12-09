import { ApiError } from "@/lib/dashboard/api";

/** Visitor-facing copy for the API's error codes: what happened and what to do next. */
const COPY: Record<string, string> = {
  TOKEN_INVALID: "This code has expired or was already used. Ask the stall to show a fresh one.",
  NOT_JOINED: "Join the passport first, then scan again.",
  ALREADY_VERIFIED_TODAY: "You already have today's stamp from this stall. Come back tomorrow.",
  VISIT_LIMIT: "You've collected every stamp this stall can give.",
  CAMPAIGN_NOT_LIVE: "The passport isn't open right now.",
  CAMPAIGN_ENDED: "The passport has closed for this festival.",
  CHECKPOINT_INACTIVE: "This stall isn't giving stamps right now.",
  WRONG_VERIFICATION_METHOD: "This stall uses a different way to stamp. Ask the staff.",
  CONSENT_REQUIRED: "Accept the festival updates to join.",
  INSUFFICIENT_POINTS: "You need more points for this one.",
  NOT_ELIGIBLE: "Collect a few more stamps to unlock this reward.",
  CLAIM_LIMIT: "You've already claimed this reward.",
  OUT_OF_STOCK: "This reward has run out.",
  REWARD_NOT_AVAILABLE: "This reward isn't available right now.",
  CAMPAIGN_NOT_FOUND: "We couldn't find that passport.",
  CHECKPOINT_NOT_FOUND: "We couldn't find that stall's code.",
  UNSUBSCRIBE_LINK_INVALID:
    "This unsubscribe link isn't valid. Use the link from the latest message you received.",
};

export function festError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code && COPY[error.code]) return COPY[error.code]!;
    if (error.kind === "unreachable")
      return "Can't reach the festival server. Check your connection.";
    if (error.kind === "unauthenticated") return "Sign in to continue.";
    return error.message;
  }
  return "Something went wrong. Try again.";
}
