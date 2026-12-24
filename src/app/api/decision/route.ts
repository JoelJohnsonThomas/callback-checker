import { z } from "zod";
import { handleAction } from "@/lib/api";
import { checkLine } from "@/lib/check-line";

// The browser says how far the call has played. It never sends the text
// itself, so nobody can use this public endpoint as a free chatbot.
const schema = z.object({ callId: z.uuid(), lineNumber: z.number().int().min(1).max(100) });

export async function POST(request: Request) {
  return handleAction(request, schema, (visitorId, { callId, lineNumber }) => checkLine(visitorId, callId, lineNumber));
}
