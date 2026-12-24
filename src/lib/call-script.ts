// The fictional call, stored as plain data. No React and no AI in this file.
//
// There are no expected decisions here on purpose. In step 2 the server will
// read lines from this file and send them to the AI, so an answer key stored
// next to the lines could leak into the prompt by accident.

export type Speaker = "rep" | "customer";

export type CallLine = {
  speaker: Speaker;
  text: string;
};

// `as const` keeps the exact strings, so ReplyId below becomes
// "agrees" | "unsure" | "declines" | "stop" instead of just `string`.
export const REPLY_IDS = ["agrees", "unsure", "declines", "stop"] as const;
export type ReplyId = (typeof REPLY_IDS)[number];

// "Thursday" only means something relative to a date and a place, so both are
// fixed. January 12, 2027 is a Tuesday. -05:00 is New York's winter offset.
export const CALL_INFO = {
  customerName: "Marcus",
  repName: "Dana",
  startedAt: "2027-01-12T10:00:00-05:00",
  timeZone: "America/New_York",
  timeZoneLabel: "New York time",
};

const OPENING: CallLine[] = [
  {
    speaker: "rep",
    text: "Hi Marcus, this is Dana. I'm calling about the life insurance quote you asked for.",
  },
  { speaker: "rep", text: "Does Thursday at 6 PM work for a quick call?" },
];

type PresetReply = {
  label: string; // shown on the page only
  text: string; // what the customer says
  rest: CallLine[]; // how the call continues after that reply
};

// The first reply leads into the full demo call. The other three end the call
// quickly, because the later lines would not make sense after them.
export const PRESET_REPLIES: Record<ReplyId, PresetReply> = {
  agrees: {
    label: "Agrees",
    text: "Thursday at six sounds good.",
    rest: [
      { speaker: "rep", text: "Great. We can go through the quote together then." },
      { speaker: "customer", text: "Actually, let me check with my wife." },
      { speaker: "rep", text: "Of course. Is there another time that might suit you both?" },
      { speaker: "customer", text: "Friday at seven would be better. Call me then." },
      { speaker: "rep", text: "Friday at 7 PM. I'll have both coverage options ready." },
      { speaker: "customer", text: "You know what? Please never call me again." },
      { speaker: "rep", text: "Understood. I'm sorry for the trouble. We won't contact you again." },
    ],
  },
  unsure: {
    label: "Unsure",
    text: "Maybe. It depends on my work schedule this week.",
    rest: [{ speaker: "rep", text: "No problem. We can pick a time once you know your schedule." }],
  },
  declines: {
    label: "Declines",
    text: "No thanks, I don't need a callback.",
    rest: [{ speaker: "rep", text: "That's fine. Thanks for your time today." }],
  },
  stop: {
    label: "Asks for no more calls",
    text: "Please take me off your list and don't contact me again.",
    rest: [{ speaker: "rep", text: "Understood. We won't contact you again." }],
  },
};

/** Returns every line of the call for the chosen first reply, in order. */
export function buildCall(replyId: ReplyId): CallLine[] {
  const reply = PRESET_REPLIES[replyId];
  return [...OPENING, { speaker: "customer", text: reply.text }, ...reply.rest];
}
