// Reads the hand-written case files. A mistake in a file stops the run with a
// line number, before any AI request is made.

import { CALL_INFO, type CallLine } from "../src/lib/call-script.ts";
import { toCallbackAt } from "../src/lib/call-time.ts";
import { DECISIONS, type Decision } from "../src/lib/decision.ts";

export type EvalCase = {
  name: string;
  lines: CallLine[]; // ends with the last customer line
  expected: Decision;
  expectedCallbackAt: string | null; // set only when confirmed is expected
  note: string | null;
};

type Draft = { name: string; startedOn: number; lines: CallLine[]; expect?: string; note?: string };

export function parseCases(text: string): EvalCase[] {
  const drafts: Draft[] = [];

  text.split(/\r?\n/).forEach((rawLine, index) => {
    const lineNumber = index + 1;
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) return;

    const match = line.match(/^(case|rep|customer|expect|note):\s*(.+)$/i);
    if (!match) fail(lineNumber, `expected "Case:", "Rep:", "Customer:", "Expect:" or "Note:" followed by text`);
    const [, label, value] = match;
    const field = label.toLowerCase();

    if (field === "case") {
      if (drafts.some((draft) => draft.name === value)) fail(lineNumber, `the name "${value}" is used twice`);
      drafts.push({ name: value, startedOn: lineNumber, lines: [] });
      return;
    }
    const draft = drafts.at(-1);
    if (!draft) fail(lineNumber, `start with a "Case:" line`);

    if (field === "rep" || field === "customer") {
      if (draft.expect) fail(lineNumber, `this comes after "Expect:". Did you forget a "Case:" line?`);
      draft.lines.push({ speaker: field, text: value });
    } else {
      const key = field as "expect" | "note";
      if (draft[key]) fail(lineNumber, `"${draft.name}" has two "${label}:" lines`);
      draft[key] = value;
    }
  });

  return drafts.map(finishCase);
}

function finishCase({ name, startedOn, lines, expect, note }: Draft): EvalCase {
  const lastCustomer = lines.findLastIndex((line) => line.speaker === "customer");
  if (lastCustomer === -1) fail(startedOn, `"${name}" has no "Customer:" line`);
  if (!expect) fail(startedOn, `"${name}" has no "Expect:" line`);

  const [word, date, time, ...extra] = expect.split(/\s+/);
  const expected = DECISIONS.find((decision) => decision === word);
  if (!expected) fail(startedOn, `"${name}" expects "${word}". Use one of: ${DECISIONS.join(", ")}`);

  let expectedCallbackAt: string | null = null;
  if (expected === "confirmed") {
    expectedCallbackAt = toCallbackAt(date ?? null, time ?? null, CALL_INFO.timeZone);
    if (!expectedCallbackAt || extra.length > 0) {
      fail(startedOn, `"${name}" needs a real date and time, like: confirmed 2027-01-18 14:00`);
    }
    if (new Date(expectedCallbackAt) <= new Date(CALL_INFO.startedAt)) {
      fail(startedOn, `"${name}" expects a time before the call took place`);
    }
  } else if (date) {
    fail(startedOn, `"${name}": only confirmed can have a date and time`);
  }
  return { name, lines: lines.slice(0, lastCustomer + 1), expected, expectedCallbackAt, note: note ?? null };
}

export const transcriptOf = (evalCase: EvalCase): string =>
  evalCase.lines.map((line) => `${line.speaker === "rep" ? "Rep" : "Customer"}: ${line.text}`).join("\n");

function fail(lineNumber: number, problem: string): never {
  throw new Error(`Line ${lineNumber}: ${problem}.`);
}
