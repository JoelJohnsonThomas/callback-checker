// Run with: npm test
// Checks the evaluation script itself, with a fake AI and no API requests.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { parseCases } from "../evaluation/cases.ts";
import { runCases, score, writeReport, type CaseResult } from "../evaluation/score.ts";
import type { Suggestion } from "../src/lib/decision.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const CASES = parseCases(`
Case: yes
Rep: Is Monday at 2 PM okay?
Customer: Monday at two is good.
Rep: Talk to you then.
Expect: confirmed 2027-01-18 14:00

Case: unsure
Customer: I might be free.
Expect: pending

Case: opt-out
Customer: Lose my number, please.
Expect: do_not_call
Note: Never says "do not call".
`);

/** Answers the cases in order. A number is an HTTP error status. */
function fakeAi(...answers: (Partial<Suggestion> | number)[]) {
  const bodies: string[] = [];
  globalThis.fetch = async (_url, init) => {
    const answer = answers[bodies.push(String(init?.body)) - 1];
    if (typeof answer === "number") return new Response("{}", { status: answer });
    const content = JSON.stringify({ quote: "", callbackDate: null, callbackTime: null, ...answer });
    return Response.json({ choices: [{ message: { content } }] });
  };
  return bodies;
}

const yes = { decision: "confirmed", quote: "Monday at two is good", callbackDate: "2027-01-18", callbackTime: "14:00" } as const;
const unsure = { decision: "pending", quote: "I might be free" } as const;
const optOut = { decision: "do_not_call", quote: "Lose my number" } as const;

const aiScore = (results: CaseResult[]) =>
  score(results.flatMap(({ evalCase, ai }) => (ai ? [{ evalCase, checked: ai.checked }] : [])));

test("cases are read, and each one stops at its last customer line", () => {
  assert.deepEqual(CASES.map(({ name, expected }) => [name, expected]), [["yes", "confirmed"], ["unsure", "pending"], ["opt-out", "do_not_call"]]);
  assert.equal(CASES[0].lines.length, 2);
  assert.equal(CASES[0].expectedCallbackAt, "2027-01-18T14:00:00-05:00");
  assert.equal(CASES[2].note, 'Never says "do not call".');
});

test("mistakes in a case file are reported with a line number", () => {
  const mistakes: [string, RegExp][] = [
    ["Customer: Hi\nExpect: pending", /Line 1: start with a "Case:"/],
    ["Case: a\nClient: Hi", /Line 2: expected "Case:"/],
    ["Case: a\nCustomer: Hi", /Line 1: "a" has no "Expect:"/],
    ["Case: a\nRep: Hi\nExpect: pending", /no "Customer:"/],
    ["Case: a\nCustomer: Hi\nExpect: maybe", /expects "maybe"/],
    ["Case: a\nCustomer: Hi\nExpect: confirmed", /needs a real date/],
    ["Case: a\nCustomer: Hi\nExpect: confirmed 2027-02-30 14:00", /needs a real date/],
    ["Case: a\nCustomer: Hi\nExpect: confirmed 2027-01-11 14:00", /before the call/],
    ["Case: a\nCustomer: Hi\nExpect: pending 2027-01-18 14:00", /only confirmed/],
    ["Case: a\nCustomer: Hi\nExpect: pending\nCustomer: Bye", /Line 4: .*forget a "Case:"/],
    ["Case: a\nCustomer: Hi\nExpect: pending\nCase: a", /Line 4: .*used twice/],
  ];
  for (const [text, message] of mistakes) assert.throws(() => parseCases(text), message);
});

test("each case gets one real request, even when a transcript repeats", async () => {
  const bodies = fakeAi(yes, yes);
  await runCases([CASES[0], CASES[0]], "fake", 0);
  assert.equal(bodies.length, 2, "no saved results");
  assert.doesNotMatch(bodies[0], /Talk to you then|Expect|2027-01-18T14/);
});

test("all right answers", async () => {
  fakeAi(yes, unsure, optOut);
  assert.deepEqual(aiScore(await runCases(CASES, "fake", 0)), {
    accuracy: { hits: 3, total: 3 },
    falseConfirmations: { hits: 0, total: 2 },
    missedOptOuts: { hits: 0, total: 1 },
    callbackTimes: { hits: 1, total: 1 },
  });
});

test("wrong answers are counted in the right place and listed with their transcript", async () => {
  fakeAi(
    { ...yes, callbackTime: "15:00" }, // right decision, wrong time
    { ...yes, quote: "I might be free" }, // false confirmation
    { decision: "declined", quote: "Lose my number" }, // missed opt-out
  );
  const results = await runCases(CASES, "fake", 0);
  assert.deepEqual(aiScore(results), {
    accuracy: { hits: 1, total: 3 },
    falseConfirmations: { hits: 1, total: 2 },
    missedOptOuts: { hits: 1, total: 1 },
    callbackTimes: { hits: 0, total: 1 },
  });
  const report = writeReport({ set: "practice", date: "2027-01-12T15:00:00Z", provider: "Fake", model: "fake", promptVersion: "x", request: {}, results });
  assert.match(report, /AI: 3 wrong/);
  assert.match(report, /Customer: Lose my number, please\.\n {2}Expected: do_not_call\n {2}Got: declined/);
  assert.match(report, /Right decision +1\/3 \(33%\)/);
});

test("needs_review is not a missed opt-out, but it is not a right answer", async () => {
  fakeAi({ ...optOut, quote: "lose my number" }); // wrong capital letter
  const result = aiScore(await runCases([CASES[2]], "fake", 0));
  assert.deepEqual([result.missedOptOuts.hits, result.accuracy.hits], [0, 0]);
});

test("a failed request is reported as failed, not scored, and never replaced by keywords", async () => {
  fakeAi(yes, 429, 500);
  const results = await runCases(CASES, "fake", 0);
  assert.deepEqual(results.map(({ ai }) => ai === null), [false, true, true]);
  assert.deepEqual(aiScore(results).accuracy, { hits: 1, total: 1 });
  const report = writeReport({ set: "final", date: "2027-01-12T15:00:00Z", provider: "Fake", model: "fake", promptVersion: "x", request: {}, results });
  assert.match(report, /Failed requests +2\/3/);
  assert.match(report, /INCOMPLETE: the AI is scored on 1 of 3 cases/);
  assert.match(report, /AI: 0 wrong/);
});
