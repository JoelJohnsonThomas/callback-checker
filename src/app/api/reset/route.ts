import { z } from "zod";
import { handleAction } from "@/lib/api";
import { REPLY_IDS } from "@/lib/call-script";
import { resetCall } from "@/lib/call-store";

const schema = z.object({ replyId: z.enum(REPLY_IDS) });

export async function POST(request: Request) {
  return handleAction(request, schema, (visitorId, { replyId }) => resetCall(visitorId, replyId));
}
