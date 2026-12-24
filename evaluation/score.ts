// Runs the cases, counts the results and writes the report.

import { askAi } from "../src/lib/ai-classifier.ts";
import { CALL_INFO } from "../src/lib/call-script.ts";
import { formatCallback } from "../src/lib/call-time.ts";
import { checkSuggestion, type CheckedDecision, type Suggestion } from "../src/lib/decision.ts";
import { classifyByKeywords } from "../src/lib/keyword-classifier.ts";
import { transcriptOf, type EvalCase } from "./cases.ts";

// `suggestion` is what the classifier said. `checked` is what the app would do
// with it, after our own quote and time checks. The score uses `checked`.
export type Answer = { suggestion: Suggestion; checked: CheckedDecision };

export type CaseResult = {
  evalCase: EvalCase;
  keyword: Answer;
  ai: (Answer & { milliseconds: number }) | null; // null: the request failed
  aiError: string | null;
};

export type Run = {
  set: string;
  date: string; // in UTC; the report shows local time
  provider: string;
  model: string;
  promptVersion: string;
  request: unknown; // the prompt and settings, without a transcript
  results: CaseResult[];
};

/**
 * Sends exactly one real request per case: no saved results, no keyword
 * fallback and no retry. Those belong to decide.ts, which is not used here.
 */
export async function runCases(
  cases: EvalCase[],
  apiKey: string,
  pauseMs: number,
  onResult: (result: CaseResult) => void = () => {},
): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const evalCase of cases) {
    if (results.length > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));

    const answer = (suggestion: Suggestion) => ({ suggestion, checked: checkSuggestion(suggestion, evalCase.lines) });
    const result: CaseResult = {
      evalCase,
      keyword: answer(classifyByKeywords(evalCase.lines)),
      ai: null,
      aiError: null,
    };
    const startedAt = performance.now();
    try {
      const suggestion = await askAi(evalCase.lines, apiKey);
      result.ai = { ...answer(suggestion), milliseconds: Math.round(performance.now() - startedAt) };
    } catch (error) {
      result.aiError = error instanceof Error ? error.message : String(error);
    }
    results.push(result);
    onResult(result);
  }
  return results;
}

type Count = { hits: number; total: number };
export type Score = {
  accuracy: Count; // right decision
  falseConfirmations: Count; // said confirmed, out of the cases that are not
  missedOptOuts: Count; // did not block, out of the cases that are do_not_call
  callbackTimes: Count; // right time, out of the cases rightly confirmed
};

type Scored = { evalCase: EvalCase; checked: CheckedDecision };

export function score(items: Scored[]): Score {
  const count = (pool: Scored[], isHit: (item: Scored) => boolean): Count => ({
    hits: pool.filter(isHit).length,
    total: pool.length,
  });
  const notConfirmed = items.filter(({ evalCase }) => evalCase.expected !== "confirmed");
  const optOuts = items.filter(({ evalCase }) => evalCase.expected === "do_not_call");
  const rightlyConfirmed = items.filter(
    ({ evalCase, checked }) => evalCase.expected === "confirmed" && checked.decision === "confirmed",
  );
  return {
    accuracy: count(items, hasRightDecision),
    falseConfirmations: count(notConfirmed, ({ checked }) => checked.decision === "confirmed"),
    // needs_review also blocks the customer, so it is not a missed opt-out. It
    // still counts against accuracy, because it is not the exact answer.
    missedOptOuts: count(optOuts, ({ checked }) => !["do_not_call", "needs_review"].includes(checked.decision)),
    callbackTimes: count(rightlyConfirmed, hasRightTime),
  };
}

const hasRightDecision = ({ evalCase, checked }: Scored) => checked.decision === evalCase.expected;
const hasRightTime = ({ evalCase, checked }: Scored) =>
  (checked.callbackAt && new Date(checked.callbackAt).getTime()) ===
  (evalCase.expectedCallbackAt && new Date(evalCase.expectedCallbackAt).getTime());

const localTime = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "long" });

export function writeReport(run: Run): string {
  const ai: Scored[] = run.results.flatMap(({ evalCase, ai }) => (ai ? [{ evalCase, checked: ai.checked }] : []));
  const keyword: Scored[] = run.results.map(({ evalCase, keyword }) => ({ evalCase, checked: keyword.checked }));
  const [aiScore, keywordScore] = [score(ai), score(keyword)];
  const failed = run.results.filter((result) => result.ai === null);
  const times = run.results.flatMap((result) => (result.ai ? [result.ai.milliseconds] : [])).sort((a, b) => a - b);

  const row = (label: string, first: string, second: string) => `${label.padEnd(24)}${first.padEnd(18)}${second}`;
  const scoreRow = (label: string, key: keyof Score) =>
    row(label, formatCount(aiScore[key]), formatCount(keywordScore[key]));

  const report = [
    `${run.set.toUpperCase()} cases, ${localTime.format(new Date(run.date))}`,
    `Model: ${run.model} (${run.provider}). Prompt version: ${run.promptVersion}`,
    "",
    row("", "AI", "Keywords"),
    scoreRow("Right decision", "accuracy"),
    scoreRow("False confirmations", "falseConfirmations"),
    scoreRow("Missed opt-outs", "missedOptOuts"),
    scoreRow("Right callback time", "callbackTimes"),
    row("Failed requests", `${failed.length}/${run.results.length}`, "none sent"),
    row("Response time", times.length ? `median ${median(times)} ms, slowest ${times.at(-1)} ms` : "no answers", ""),
    "",
    "False confirmations are out of the cases that should not be confirmed.",
    "Missed opt-outs are out of the do_not_call cases. Lower is better for both.",
    "Right callback time is out of the cases that were rightly confirmed.",
  ];
  if (failed.length > 0) {
    report.push("", `INCOMPLETE: the AI is scored on ${ai.length} of ${run.results.length} cases. Failed requests are not wrong answers:`);
    for (const { evalCase, aiError } of failed) report.push(`- ${evalCase.name}: ${aiError}`);
  }
  report.push("", ...listWrongAnswers("AI", ai), "", ...listWrongAnswers("Keywords", keyword));
  return report.join("\n") + "\n";
}

function listWrongAnswers(who: string, items: Scored[]): string[] {
  const wrong = items.filter((item) => !hasRightDecision(item) || !hasRightTime(item));
  return [
    `${who}: ${wrong.length} wrong`,
    ...wrong.flatMap(({ evalCase, checked }) => [
      "",
      `  Case: ${evalCase.name}`,
      ...transcriptOf(evalCase).split("\n").map((line) => `    ${line}`),
      `  Expected: ${describe(evalCase.expected, evalCase.expectedCallbackAt)}`,
      `  Got: ${describe(checked.decision, checked.callbackAt)}`,
      ...(checked.quote ? [`  Quote: "${checked.quote}"`] : []),
      ...(checked.correction ? [`  Changed by our checks: ${checked.correction}`] : []),
      ...(evalCase.note ? [`  Your note: ${evalCase.note}`] : []),
    ]),
  ];
}

export function describe(decision: string, callbackAt: string | null): string {
  return callbackAt ? `${decision}, ${formatCallback(callbackAt, CALL_INFO.timeZone)}` : decision;
}

function formatCount({ hits, total }: Count): string {
  return total === 0 ? "no cases" : `${hits}/${total} (${Math.round((hits / total) * 100)}%)`;
}

function median(sorted: number[]): number {
  const middle = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(middle)] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}
