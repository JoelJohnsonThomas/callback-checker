// What a classifier may suggest, and the checks our own code runs on it.
// The AI and the keyword classifier return the same shape and go through the
// same checks, so neither gets special treatment.

import { z } from "zod";
import { CALL_INFO, type CallLine } from "./call-script.ts";
import { toCallbackAt } from "./call-time.ts";

export const DECISIONS = ["confirmed", "pending", "declined", "do_not_call"] as const;
export type Decision = (typeof DECISIONS)[number];

// Like a Pydantic model: it validates the AI's JSON when the app runs, and it
// also generates the JSON schema that we send to the AI.
export const suggestionSchema = z.object({
  decision: z.enum(DECISIONS),
  quote: z.string(),
  callbackDate: z.string().nullable().describe("YYYY-MM-DD, or null unless confirmed"),
  callbackTime: z.string().nullable().describe("24-hour HH:MM, or null unless confirmed"),
});
export type Suggestion = z.infer<typeof suggestionSchema>;

// "needs_review" is not something a classifier can answer. Only the check below
// produces it, for an opt-out that we can neither prove nor safely ignore.
export type Outcome = Decision | "needs_review";

export type CheckedDecision = {
  decision: Outcome;
  quote: string | null;
  quoteLineIndex: number | null; // which line of the call the quote is from
  callbackAt: string | null; // e.g. "2027-01-14T18:00:00-05:00"
  correction: string | null; // why our code changed the suggestion, if it did
};

/**
 * Never trust a suggestion as it is. One that fails a check becomes pending,
 * except a do_not_call: ignoring a real opt-out is worse than blocking a
 * customer by mistake, so that becomes needs_review and blocks everything.
 */
export function checkSuggestion(suggestion: Suggestion, playedLines: CallLine[]): CheckedDecision {
  const quote = suggestion.quote.trim();
  const quoteLineIndex = playedLines.findLastIndex(
    (line) => line.speaker === "customer" && quote !== "" && line.text.includes(quote),
  );

  if (quoteLineIndex === -1) {
    const possibleOptOut = suggestion.decision === "do_not_call";
    return {
      decision: possibleOptOut ? "needs_review" : "pending",
      quote: null,
      quoteLineIndex: null,
      callbackAt: null,
      correction: possibleOptOut
        ? "The customer may have asked for no more contact, but the quote did not exactly match their words. A person needs to check."
        : "The quote did not exactly match the customer's words, so this is treated as pending.",
    };
  }

  const result = { decision: suggestion.decision, quote, quoteLineIndex, callbackAt: null, correction: null };
  if (suggestion.decision !== "confirmed") return result;

  const callbackAt = toCallbackAt(suggestion.callbackDate, suggestion.callbackTime, CALL_INFO.timeZone);
  if (!callbackAt || new Date(callbackAt) <= new Date(CALL_INFO.startedAt)) {
    return {
      ...result,
      decision: "pending",
      correction: "There was no valid future day and time, so this is treated as pending.",
    };
  }
  return { ...result, callbackAt };
}
