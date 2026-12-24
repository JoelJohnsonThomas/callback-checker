import { CALL_INFO, type CallLine } from "@/lib/call-script";
import type { CallState, DecisionRecord } from "@/lib/call-store";
import { formatCallback } from "@/lib/call-time";
import type { DecisionSource } from "@/lib/decide";
import type { Outcome } from "@/lib/decision";

const OUTCOME_STYLES: Record<Outcome, { label: string; className: string }> = {
  confirmed: { label: "Confirmed", className: "bg-emerald-100 text-emerald-950" },
  pending: { label: "Pending", className: "bg-amber-100 text-amber-950" },
  declined: { label: "Declined", className: "bg-slate-200 text-slate-900" },
  do_not_call: { label: "Do not call", className: "bg-red-100 text-red-950" },
  needs_review: { label: "Possible opt-out: needs review", className: "bg-red-100 text-red-950" },
};

const SOURCE_LABELS: Record<DecisionSource, string> = {
  ai: "AI",
  saved: "Saved result",
  keyword: "Keyword mode",
};

type Props = {
  call: CallState;
  lines: CallLine[];
  customerLine: number; // line number of the newest customer line, 0 if none yet
  isChecking: boolean;
  error: string | null;
  message: string | null;
  canAct: boolean; // false while the newest line has no decision, or a click is being handled
  onRetry: () => void;
  onApprove: (decisionId: string) => void;
  onCall: () => void;
};

export function DecisionPanel(props: Props) {
  const { call, lines, customerLine, isChecking, error, message, canAct, onRetry, onApprove, onCall } = props;

  // After an opt-out, keep showing the decision that caused it. Otherwise show
  // the decision for the newest customer line.
  const current =
    call.status === "open"
      ? call.decisions.find((decision) => decision.lineNumber === customerLine)
      : call.decisions.findLast((decision) => decision.decision === call.status);

  return (
    <section
      aria-labelledby="decision-heading"
      className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6"
    >
      <h2 id="decision-heading" className="text-lg font-semibold">
        Callback decision
      </h2>

      <div role="status" className="mt-4">
        {current ? (
          <CurrentDecision decision={current} lines={lines} />
        ) : error ? (
          <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-950">
            <p>{error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-3 min-h-11 rounded-lg border border-red-300 bg-white px-4 text-sm font-semibold hover:bg-red-100"
            >
              Try again
            </button>
          </div>
        ) : (
          <p className="text-slate-600">
            {isChecking ? "Checking the customer's reply…" : "Waiting for the customer's first reply."}
          </p>
        )}
      </div>

      <div className="mt-6 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => current && onApprove(current.id)}
          disabled={!call.canApprove || !canAct}
          className="min-h-11 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white transition-colors enabled:hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Approve
        </button>
        <button
          type="button"
          onClick={onCall}
          disabled={!call.canCall || !canAct}
          className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold transition-colors enabled:hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Call
        </button>
      </div>
      <p role="status" className="mt-2 text-sm text-slate-700">
        {message ?? (call.status === "open" ? "" : "Approve and Call are blocked until Reset.")}
      </p>

      <h3 className="mt-4 text-sm font-medium">Saved callback</h3>
      <SavedCallback call={call} />

      <h3 className="mt-6 border-t border-slate-200 pt-5 text-sm font-medium">History</h3>
      {call.decisions.length === 0 ? (
        <p className="mt-1 text-slate-600">No decisions yet</p>
      ) : (
        <ol className="mt-3 space-y-3 text-sm">
          {call.decisions.toReversed().map((decision) => (
            <li key={decision.id}>
              <OutcomeBadge outcome={decision.decision} />
              <p className="mt-1 text-slate-700">
                Line {decision.lineNumber}, {SOURCE_LABELS[decision.source]}
                {decision.callbackAt && `, ${formatCallback(decision.callbackAt, CALL_INFO.timeZone)}`}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function CurrentDecision({ decision, lines }: { decision: DecisionRecord; lines: CallLine[] }) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <OutcomeBadge outcome={decision.decision} large />
        <span className="rounded-md border border-slate-300 px-2 py-1 text-sm font-medium">
          {SOURCE_LABELS[decision.source]}
        </span>
      </div>
      {decision.notice && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">{decision.notice}</p>}
      {decision.correction && <p className="mt-3 rounded-lg bg-slate-100 p-3 text-sm">{decision.correction}</p>}

      <dl className="mt-5 space-y-4">
        <div>
          <dt className="text-sm font-medium">Customer&apos;s words</dt>
          <dd className="mt-1">
            {decision.quote !== null && decision.quoteLineIndex !== null ? (
              <HighlightedLine text={lines[decision.quoteLineIndex].text} quote={decision.quote} />
            ) : (
              <span className="text-slate-600">No matching quote</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-sm font-medium">Callback time</dt>
          <dd className="mt-1">
            {decision.callbackAt ? (
              <>
                {formatCallback(decision.callbackAt, CALL_INFO.timeZone)}
                <span className="block text-sm text-slate-600">{CALL_INFO.timeZoneLabel}</span>
              </>
            ) : (
              <span className="text-slate-600">None</span>
            )}
          </dd>
        </div>
      </dl>
    </>
  );
}

/** The newest approved callback: saved, cancelled, or none yet. */
function SavedCallback({ call }: { call: CallState }) {
  const callback = call.callbacks.at(-1);
  if (!callback) return <p className="mt-1 text-slate-600">None yet</p>;

  const time = formatCallback(callback.callbackAt, CALL_INFO.timeZone);
  return callback.status === "active" ? (
    <p className="mt-1">{time}</p>
  ) : (
    <p className="mt-1 text-slate-600">
      Cancelled: <s>{time}</s>
    </p>
  );
}

function OutcomeBadge({ outcome, large = false }: { outcome: Outcome; large?: boolean }) {
  const { label, className } = OUTCOME_STYLES[outcome];
  const size = large ? "px-3 py-1.5 text-lg" : "px-2 py-0.5 text-sm";
  return <span className={`inline-block rounded-md font-semibold ${size} ${className}`}>{label}</span>;
}

/** Shows the customer's whole line with the quoted part marked. */
function HighlightedLine({ text, quote }: { text: string; quote: string }) {
  const start = text.indexOf(quote);
  return (
    <blockquote className="leading-relaxed">
      “{text.slice(0, start)}
      <mark className="rounded bg-yellow-200 px-0.5">{quote}</mark>
      {text.slice(start + quote.length)}”
    </blockquote>
  );
}
