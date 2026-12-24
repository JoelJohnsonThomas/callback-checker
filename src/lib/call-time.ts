// Turns "Thursday at 18:00" in the call's time zone into one exact moment.

const DAY_MS = 24 * 60 * 60 * 1000;

export type CalendarDay = { date: string; weekday: string };

/** The day of the call and the days after it, e.g. { date: "2027-01-14", weekday: "Thursday" }. */
export function upcomingDays(startedAt: string, timeZone: string, count = 14): CalendarDay[] {
  // The en-CA locale writes dates as YYYY-MM-DD.
  const firstDate = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(startedAt));
  const noon = new Date(`${firstDate}T12:00:00Z`).getTime();
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });

  return Array.from({ length: count }, (_, i) => {
    const day = new Date(noon + i * DAY_MS);
    return { date: day.toISOString().slice(0, 10), weekday: weekday.format(day) };
  });
}

/** The zone's distance from UTC at one moment, e.g. "-05:00" for New York in winter. */
function offsetAt(moment: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }).formatToParts(moment);
  const name = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  return name.replace("GMT", "") || "+00:00";
}

/** Returns e.g. "2027-01-14T18:00:00-05:00", or null if the date or time is not real. */
export function toCallbackAt(date: string | null, time: string | null, timeZone: string): string | null {
  if (!date || !time) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;

  // JavaScript turns February 30 into March 2, so check the date survives a round trip.
  const asUtc = new Date(`${date}T${time}:00Z`);
  if (Number.isNaN(asUtc.getTime()) || asUtc.toISOString().slice(0, 10) !== date) return null;

  // The offset depends on the moment (daylight saving), and the moment depends
  // on the offset. Guess once, then look the offset up again.
  const guess = offsetAt(asUtc, timeZone);
  const offset = offsetAt(new Date(`${date}T${time}:00${guess}`), timeZone);
  return `${date}T${time}:00${offset}`;
}

/** Returns e.g. "Thursday, January 14 at 6:00 PM". */
export function formatCallback(callbackAt: string, timeZone: string): string {
  const moment = new Date(callbackAt);
  const day = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone });
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  return `${day.format(moment)} at ${time.format(moment)}`;
}
