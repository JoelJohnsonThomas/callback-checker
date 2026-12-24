// Shared by every API route: who is asking, are they asking too often, is the
// input valid, and how each kind of error is reported.

import { cookies } from "next/headers";
import type { z } from "zod";
import { AiError } from "./ai-classifier";
import { ActionError, type CallState } from "./call-store";
import { isOverLimit } from "./rate-limit";
import { isVisitorId, VISITOR_COOKIE } from "./visitor";

// Playing the whole call and clicking every button takes about 10 requests.
const VISITOR_REQUESTS_PER_MINUTE = 40;

export async function handleAction<Input>(
  request: Request,
  schema: z.ZodType<Input>,
  action: (visitorId: string, input: Input) => Promise<CallState>,
): Promise<Response> {
  const visitorId = (await cookies()).get(VISITOR_COOKIE)?.value;
  if (!isVisitorId(visitorId)) return fail(400, "This demo needs cookies. Allow them and reload the page.");

  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return fail(400, "Invalid request.");

  try {
    if (await isOverLimit(`visitor:${visitorId}`, VISITOR_REQUESTS_PER_MINUTE, 60)) {
      return fail(429, "Too many requests. Please wait a minute and try again.");
    }
    return Response.json(await action(visitorId, input.data));
  } catch (error) {
    if (error instanceof ActionError) return fail(409, error.message);
    if (error instanceof AiError) return fail(502, error.message);
    console.error(error); // details stay in the server log
    return fail(500, "Something went wrong, so nothing was saved.");
  }
}

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status });
}
