// A deliberately simple baseline to compare with the AI. It looks for phrases
// in the customer's latest line and does not understand context: for example,
// "don't call me before noon" counts as do_not_call.

import { CALL_INFO, type CallLine } from "./call-script.ts";
import { upcomingDays } from "./call-time.ts";
import type { Decision, Suggestion } from "./decision.ts";

// Checked from top to bottom. The strongest refusal comes first.
const RULES: { decision: Decision; pattern: RegExp }[] = [
  {
    decision: "do_not_call",
    pattern: /\b(never|stop|don't|do not) (ever )?(call|contact|phone|ring)(ing)?\b|\btake me off\b|\bremove me\b/i,
  },
  { decision: "declined", pattern: /\b(no thanks|no thank you|not interested|(don't|do not) (need|want))\b/i },
  { decision: "pending", pattern: /\b(maybe|might|possibly|not sure|depends|if|check with|think about|let me (check|think|see|ask))\b/i },
  { decision: "confirmed", pattern: /\b(yes|yeah|sure|okay|ok|fine|great|perfect|works|sounds good|better|call me)\b/i },
];

const HOURS = ["twelve", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven"];
const TIME = new RegExp(`\\bat (\\d{1,2}|${HOURS.join("|")})\\b(?::(\\d{2}))?\\s*(am|pm)?`, "i");

export function classifyByKeywords(playedLines: CallLine[]): Suggestion {
  const customerText = playedLines.findLast((line) => line.speaker === "customer")?.text ?? "";
  const repText = playedLines.findLast((line) => line.speaker === "rep")?.text ?? "";

  const rule = RULES.find(({ pattern }) => pattern.test(customerText));
  const sentences = customerText.match(/[^.!?]+[.!?]*/g) ?? [];
  const suggestion: Suggestion = {
    decision: rule?.decision ?? "pending",
    quote: (sentences.find((sentence) => rule?.pattern.test(sentence)) ?? customerText).trim(),
    callbackDate: null,
    callbackTime: null,
  };
  if (suggestion.decision !== "confirmed") return suggestion;

  // "Sounds good" can accept the day and time that the rep just offered.
  const callbackDate = findDate(customerText) ?? findDate(repText);
  const callbackTime = findTime(customerText) ?? findTime(repText);
  if (!callbackDate || !callbackTime) return { ...suggestion, decision: "pending" };
  return { ...suggestion, callbackDate, callbackTime };
}

function findDate(text: string): string | null {
  const [, ...laterDays] = upcomingDays(CALL_INFO.startedAt, CALL_INFO.timeZone);
  if (/\btomorrow\b/i.test(text)) return laterDays[0].date;
  return laterDays.find((day) => new RegExp(`\\b${day.weekday}\\b`, "i").test(text))?.date ?? null;
}

function findTime(text: string): string | null {
  const match = text.match(TIME);
  if (!match) return null;
  const [, hourText, minutes = "00", period] = match;

  const wordIndex = HOURS.indexOf(hourText.toLowerCase());
  const hour = wordIndex >= 0 ? wordIndex : Number(hourText) % 12; // 12 counts as 0
  // With no AM or PM, assume a call happens between 8 AM and 7:59 PM.
  const isPm = period ? period.toLowerCase() === "pm" : hour < 8;
  return `${String(hour + (isPm ? 12 : 0)).padStart(2, "0")}:${minutes}`;
}
