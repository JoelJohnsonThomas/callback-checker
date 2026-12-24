import { NextResponse, type NextRequest } from "next/server";
import { isVisitorId, VISITOR_COOKIE } from "@/lib/visitor";

// Next.js runs this before it renders the page. It gives new browsers an ID.
export function proxy(request: NextRequest) {
  if (isVisitorId(request.cookies.get(VISITOR_COOKIE)?.value)) return NextResponse.next();

  const id = crypto.randomUUID();
  request.cookies.set(VISITOR_COOKIE, id); // so the page can read it right now
  const response = NextResponse.next({ request });
  response.cookies.set(VISITOR_COOKIE, id, {
    httpOnly: true, // scripts in the browser cannot read it
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:",
    maxAge: 60 * 60 * 24,
  });
  return response;
}

export const config = { matcher: "/" };
