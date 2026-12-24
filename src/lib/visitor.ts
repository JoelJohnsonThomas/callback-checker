// Each browser gets a random ID in a cookie, so visitors have separate data
// without a login. The ID says nothing about who the visitor is.

export const VISITOR_COOKIE = "visitor_id";

export function isVisitorId(value: string | undefined): value is string {
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value ?? "");
}
