import { cookies } from "next/headers";
import { CallbackDemo } from "@/components/CallbackDemo";
import { CALL_INFO } from "@/lib/call-script";
import { loadCall, type CallState } from "@/lib/call-store";
import { isVisitorId, VISITOR_COOKIE } from "@/lib/visitor";

/** This visitor's call from the database, or null if it cannot be loaded. */
async function findCall(): Promise<CallState | null> {
  const visitorId = (await cookies()).get(VISITOR_COOKIE)?.value;
  if (!isVisitorId(visitorId)) return null;
  try {
    return await loadCall(visitorId);
  } catch (error) {
    console.error(error); // details stay in the server log
    return null;
  }
}

// This page runs on the server. Only CallbackDemo, which needs clicks and
// timers, is sent to the browser as interactive code.
export default async function Home() {
  const call = await findCall();
  const callDate = new Intl.DateTimeFormat("en-US", {
    dateStyle: "full",
    timeZone: CALL_INFO.timeZone,
  }).format(new Date(CALL_INFO.startedAt));

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
      <header className="mb-6">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Callback Checker</h1>
          <p className="rounded-lg bg-amber-100 px-3 py-1.5 text-sm font-medium text-amber-950">
            Independent demo. All calls are fictional.
          </p>
        </div>
        <p className="mt-2 text-slate-700">
          Replay a life insurance sales call and check whether the customer really agreed to a
          callback.
        </p>
        <p className="mt-2 text-sm text-slate-600">
          Call date: {callDate}, {CALL_INFO.timeZoneLabel}
        </p>
      </header>

      {call ? (
        <CallbackDemo initialCall={call} />
      ) : (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-950">
          The demo could not reach its database. Please reload the page in a moment.
        </p>
      )}
    </main>
  );
}
