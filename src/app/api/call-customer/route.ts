import { z } from "zod";
import { handleAction } from "@/lib/api";
import { requestCall } from "@/lib/call-store";

const schema = z.object({ callId: z.uuid() });

// Simulated: the server checks that calling is allowed, and nothing is dialed.
export async function POST(request: Request) {
  return handleAction(request, schema, (visitorId, { callId }) => requestCall(visitorId, callId));
}
