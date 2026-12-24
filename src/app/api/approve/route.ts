import { z } from "zod";
import { handleAction } from "@/lib/api";
import { approveDecision } from "@/lib/call-store";

const schema = z.object({ callId: z.uuid(), decisionId: z.uuid() });

export async function POST(request: Request) {
  return handleAction(request, schema, (visitorId, { callId, decisionId }) =>
    approveDecision(visitorId, callId, decisionId),
  );
}
