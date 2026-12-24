// Run with: npm test
// Dates, quote checks, AI errors and keywords. No database needed. fetch() is
// replaced with a fake AI, so these tests use no API requests and say nothing
// about how accurate the real AI is.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { AiError, askAi, buildAiRequest, RateLimitError } from "../src/lib/ai-classifier.ts";
import { buildCall, type CallLine } from "../src/lib/call-script.ts";
import { toCallbackAt, upcomingDays } from "../src/lib/call-time.ts";
import { checkSuggestion, type Suggestion } from "../src/lib/decision.ts";
import { classifyByKeywords } from "../src/lib/keyword-classifier.ts";

const NEW_YORK = "America/New_York";
const realFetch = globalThis.fetch;

function fakeAi(reply: () => Response) {
  globalThis.fetch = async () => reply();
}

const answer = (content: unknown) => () => Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });

const call = (...lines: [CallLine["speaker"], string][]): CallLine[] =>
  lines.map(([speaker, text]) => ({ speaker, text }));

const accepted = call(["rep", "How about Monday at 2 PM?"], ["customer", "Monday at two is good."]);
const confirmed: Suggestion = {
  decision: "confirmed",
  quote: "Monday at two is good",
  callbackDate: "2027-01-18",
  callbackTime: "14:00",
};

afterEach(() => {
  globalThis.fetch = realFetch;
});

// Dates and times

test("weekday names map to the right dates after the call", () => {
  const days = upcomingDays("2027-01-12T10:00:00-05:00", NEW_YORK);
  assert.deepEqual(days[0], { date: "2027-01-12", weekday: "Tuesday" });
  assert.deepEqual(days[2], { date: "2027-01-14", weekday: "Thursday" });
  assert.deepEqual(days[3], { date: "2027-01-15", weekday: "Friday" });
});

test("a late evening call uses the New York date, not the UTC date", () => {
  assert.equal(upcomingDays("2027-01-12T23:30:00-05:00", NEW_YORK)[0].date, "2027-01-12");
});

test("callback times use the winter and summer offsets", () => {
  assert.equal(toCallbackAt("2027-01-14", "18:00", NEW_YORK), "2027-01-14T18:00:00-05:00");
  assert.equal(toCallbackAt("2027-07-14", "18:00", NEW_YORK), "2027-07-14T18:00:00-04:00");
});

test("dates and times that do not exist are rejected", () => {
  assert.equal(toCallbackAt("2027-02-30", "18:00", NEW_YORK), null);
  assert.equal(toCallbackAt("2027-01-14", "25:00", NEW_YORK), null);
  assert.equal(toCallbackAt("Thursday", "6 PM", NEW_YORK), null);
  assert.equal(toCallbackAt("2027-01-14", null, NEW_YORK), null);
});

// Checks on a suggestion

test("a confirmed suggestion with a real quote and time is kept", () => {
  const result = checkSuggestion(confirmed, accepted);
  assert.equal(result.decision, "confirmed");
  assert.equal(result.quoteLineIndex, 1);
  assert.equal(result.callbackAt, "2027-01-18T14:00:00-05:00");
  assert.equal(result.correction, null);
});

test("a quote that is not the customer's exact words becomes pending", () => {
  const badQuotes = [
    "Monday at 2 is good", // reworded
    "monday at two is good", // different capital letter
    "How about Monday at 2 PM?", // said by the rep
    "2 PM? Monday at two", // joins two lines
    "", // empty
  ];
  for (const quote of badQuotes) {
    const result = checkSuggestion({ ...confirmed, quote }, accepted);
    assert.equal(result.decision, "pending", quote);
    assert.equal(result.quote, null, quote);
    assert.equal(result.callbackAt, null, quote);
    assert.ok(result.correction, quote);
  }
});

test("do_not_call with a quote that does not match becomes needs_review, never pending", () => {
  const lines = call(["customer", "Please never call me again."]);
  for (const quote of ["Do not call me again", "please never call me again", ""]) {
    const suggestion: Suggestion = { decision: "do_not_call", quote, callbackDate: null, callbackTime: null };
    const result = checkSuggestion(suggestion, lines);
    assert.equal(result.decision, "needs_review", quote);
    assert.equal(result.quote, null, quote);
  }
});

test("confirmed without a valid future time becomes pending", () => {
  assert.equal(checkSuggestion({ ...confirmed, callbackTime: null }, accepted).decision, "pending");
  assert.equal(checkSuggestion({ ...confirmed, callbackDate: "2027-01-11" }, accepted).decision, "pending");
});

test("a time attached to any other decision is dropped", () => {
  const result = checkSuggestion({ ...confirmed, decision: "declined" }, accepted);
  assert.equal(result.decision, "declined");
  assert.equal(result.callbackAt, null);
});

// Talking to the AI

test("the request contains the played lines and nothing after them", () => {
  const request = JSON.stringify(buildAiRequest(buildCall("agrees").slice(0, 3)));
  assert.match(request, /Thursday at six sounds good/);
  assert.doesNotMatch(request, /check with my wife|Friday at seven|never call me/);
});

test("a rate limit error carries the wait time", async () => {
  fakeAi(() => new Response("{}", { status: 429, headers: { "retry-after": "7.2" } }));
  await assert.rejects(askAi(accepted, "fake"), (error) => error instanceof RateLimitError && error.retryAfterSeconds === 8);
});

test("server errors, network errors, timeouts and bad answers all raise AiError", async () => {
  const failures: (() => Response)[] = [
    () => new Response("oops", { status: 500 }),
    () => { throw new TypeError("network down"); },
    () => { throw new DOMException("too slow", "TimeoutError"); },
    answer({ decision: "maybe", quote: "x", callbackDate: null, callbackTime: null }),
    () => Response.json({ choices: [{ message: { content: "not json" } }] }),
    () => Response.json({ choices: [] }),
  ];
  for (const failure of failures) {
    fakeAi(failure);
    await assert.rejects(askAi(accepted, "fake"), AiError);
  }
});

// Keyword classifier

test("keyword classifier handles simple phrases", () => {
  const cases: [string, Suggestion["decision"]][] = [
    ["Yes, Monday at 2 pm works.", "confirmed"],
    ["Yes, that could be nice.", "pending"], // no day or time
    ["I might be free, not sure.", "pending"],
    ["I'm not interested.", "declined"],
    ["Stop calling this number.", "do_not_call"],
    ["Hello?", "pending"],
  ];
  for (const [text, expected] of cases) {
    assert.equal(classifyByKeywords(call(["customer", text])).decision, expected, text);
  }
});

test("keyword classifier takes the day and time from the rep when needed", () => {
  const result = classifyByKeywords(call(["rep", "Is tomorrow at 9:30 AM okay?"], ["customer", "Sure."]));
  assert.equal(result.callbackDate, "2027-01-13");
  assert.equal(result.callbackTime, "09:30");
});
