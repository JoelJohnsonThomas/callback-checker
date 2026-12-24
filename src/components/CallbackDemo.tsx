"use client";

// This component owns all the state for the page. The components it renders
// only receive values and show them, so there is one place to look when
// something changes.

import { useEffect, useRef, useState } from "react";
import { buildCall, CALL_INFO, PRESET_REPLIES, REPLY_IDS, type ReplyId } from "@/lib/call-script";
import type { CallState } from "@/lib/call-store";
import { DecisionPanel } from "./DecisionPanel";
import { Transcript } from "./Transcript";

const LINE_DELAY_MS = 1800;

const buttonBase =
  "min-h-11 rounded-lg px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40";

type ServerAnswer = { call: CallState; error?: never } | { call?: never; error: string };

async function post(path: string, body: object, signal?: AbortSignal): Promise<ServerAnswer> {
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const answer = await response.json();
    return response.ok ? { call: answer } : { error: answer.error };
  } catch {
    return { error: "The server could not be reached, so nothing was saved." };
  }
}

export function CallbackDemo({ initialCall }: { initialCall: CallState }) {
  // The server's latest answer: decisions, callbacks and what is allowed. The
  // page never works out the rules itself.
  const [call, setCall] = useState(initialCall);

  // How far this page has played. After a reload, continue where it stopped.
  const [playedCount, setPlayedCount] = useState(initialCall.latestLine);
  const [playRequested, setPlayRequested] = useState(false);

  const [lineError, setLineError] = useState<{ line: number; message: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null); // result of Approve, Call or Reset
  const [isBusy, setIsBusy] = useState(false); // Approve, Call or Reset is running

  // Lets Reset cancel decision requests that are still running.
  const abortRef = useRef<AbortController | null>(null);

  // Everything below is worked out from the state above, not stored.
  const lines = buildCall(call.replyId);
  const playedLines = lines.slice(0, playedCount);
  const isFinished = playedCount >= lines.length;
  const isPlaying = playRequested && !isFinished;
  const customerLine = playedLines.findLastIndex((line) => line.speaker === "customer") + 1;
  const isOptedOut = call.status !== "open";
  const needsDecision =
    customerLine > 0 && !isOptedOut && !call.decisions.some((decision) => decision.lineNumber === customerLine);
  const currentError = needsDecision && lineError?.line === customerLine ? lineError.message : null;
  const isChecking = needsDecision && currentError === null;

  // Answers can arrive out of order. The version goes up with every change on
  // the server, so an older snapshot of the same call is ignored.
  function showCall(next: CallState) {
    setCall((shown) => (next.callId === shown.callId && next.version < shown.version ? shown : next));
  }

  function showNextLine() {
    setMessage(null);
    setPlayedCount((count) => Math.min(count + 1, lines.length));
  }

  function togglePlay() {
    if (!isPlaying && !isChecking) showNextLine(); // respond at once instead of after the delay
    setPlayRequested(!isPlaying);
  }

  async function reset(replyId: ReplyId) {
    abortRef.current?.abort();
    abortRef.current = null;
    setPlayRequested(false);
    setIsBusy(true);
    const answer = await post("/api/reset", { replyId });
    setIsBusy(false);
    if (!answer.call) return setMessage(answer.error);
    setCall(answer.call);
    setPlayedCount(0);
    setLineError(null);
    setMessage(null);
  }

  async function checkLine(line: number) {
    abortRef.current ??= new AbortController();
    const { signal } = abortRef.current;
    const answer = await post("/api/decision", { callId: call.callId, lineNumber: line }, signal);
    if (signal.aborted) return; // the call was reset while we waited
    if (answer.call) return showCall(answer.call);
    setLineError({ line, message: answer.error });
    setPlayRequested(false); // stop so the error can be read
  }

  function retry() {
    setLineError(null);
    checkLine(customerLine);
  }

  async function runAction(path: string, body: object, successMessage: string) {
    setIsBusy(true);
    const answer = await post(path, { callId: call.callId, ...body });
    setIsBusy(false);
    if (answer.call) showCall(answer.call);
    setMessage(answer.error ?? successMessage);
  }

  // Ask for a decision each time a new customer line appears.
  const newestLineNeedsDecision = needsDecision && customerLine === playedCount;
  useEffect(() => {
    if (newestLineNeedsDecision) checkLine(playedCount);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- checkLine is new on every render
  }, [playedCount, call.callId, newestLineNeedsDecision]);

  // While playing, schedule one line at a time, and wait for a decision before
  // moving on. Each new line changes playedCount, which runs this effect again
  // and schedules the next one. The returned function cancels the timer on
  // Pause, Reset or Next line, so two timers can never run at once.
  useEffect(() => {
    if (!isPlaying || isChecking) return;
    const timer = setTimeout(showNextLine, LINE_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- showNextLine is new on every render
  }, [isPlaying, isChecking, playedCount]);

  return (
    <div className="grid gap-5 lg:grid-cols-[3fr_2fr] lg:items-start">
      <section
        aria-labelledby="call-heading"
        className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6"
      >
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="call-heading" className="text-lg font-semibold">
            The call
          </h2>
          <p className="text-sm tabular-nums text-slate-600">
            Line {playedCount} of {lines.length}
          </p>
        </div>

        <fieldset className="mt-4" disabled={isBusy || isOptedOut}>
          <legend className="text-sm font-medium">Customer&apos;s first reply</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {REPLY_IDS.map((id) => (
              <label
                key={id}
                className="flex min-h-11 cursor-pointer items-center rounded-lg border border-slate-300 px-3 text-sm hover:bg-slate-50 has-checked:border-teal-700 has-checked:bg-teal-50 has-checked:font-semibold has-checked:text-teal-900 has-disabled:cursor-not-allowed has-disabled:opacity-60 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-teal-700"
              >
                <input
                  type="radio"
                  name="first-reply"
                  value={id}
                  checked={call.replyId === id}
                  onChange={() => reset(id)}
                  className="sr-only"
                />
                {PRESET_REPLIES[id].label}
              </label>
            ))}
          </div>
          <p className="mt-2 text-sm text-slate-600">
            “{PRESET_REPLIES[call.replyId].text}”{" "}
            {isOptedOut ? "Press Reset to try another reply." : "Changing the reply restarts the call."}
          </p>
        </fieldset>

        <Transcript lines={playedLines} />

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={togglePlay}
            disabled={isFinished || isBusy}
            className={`${buttonBase} min-w-20 bg-teal-700 text-white enabled:hover:bg-teal-800`}
          >
            {isPlaying ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            onClick={showNextLine}
            disabled={isFinished || isBusy}
            className={`${buttonBase} border border-slate-300 enabled:hover:bg-slate-50`}
          >
            Next line
          </button>
          <button
            type="button"
            onClick={() => reset(call.replyId)}
            disabled={playedCount === 0 || isBusy}
            className={`${buttonBase} border border-slate-300 enabled:hover:bg-slate-50`}
          >
            Reset
          </button>
        </div>
      </section>

      <DecisionPanel
        call={call}
        lines={lines}
        customerLine={customerLine}
        isChecking={isChecking}
        error={currentError}
        message={message}
        canAct={!needsDecision && !isBusy}
        onRetry={retry}
        onApprove={(decisionId) => runAction("/api/approve", { decisionId }, "Callback saved.")}
        onCall={() =>
          runAction("/api/call-customer", {}, `Simulated call to ${CALL_INFO.customerName}. No real call was made.`)
        }
      />
    </div>
  );
}
