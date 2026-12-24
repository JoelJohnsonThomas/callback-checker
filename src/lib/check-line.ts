// The full path for one customer line: note it, decide, record the decision.

import { buildCall } from "./call-script.ts";
import { recordDecision, startLine, type CallState } from "./call-store.ts";
import { decide } from "./decide.ts";

export async function checkLine(visitorId: string, callId: string, lineNumber: number): Promise<CallState> {
  const call = await startLine(visitorId, callId, lineNumber);

  // After an opt-out there is nothing left to decide, so do not ask the AI.
  const alreadyDecided = call.decisions.some((decision) => decision.lineNumber === lineNumber);
  if (call.status !== "open" || alreadyDecided) return call;

  // No database lock is held during this slow step, so other requests can
  // finish first. recordDecision() deals with an answer that arrives late.
  const result = await decide(buildCall(call.replyId).slice(0, lineNumber));
  return recordDecision(visitorId, callId, lineNumber, result);
}
