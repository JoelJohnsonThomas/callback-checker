// Run with: npm test
// The eight rules plus the opt-out rules, tested against a real PostgreSQL
// database. fetch() is replaced with a fake AI, so no API requests are used.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { AiError } from "../src/lib/ai-classifier.ts";
import { AI_CONFIG } from "../src/lib/ai-config.ts";
import {
  ActionError, approveDecision, loadCall, recordDecision, requestCall, resetCall, startLine, type CallState,
} from "../src/lib/call-store.ts";
import { checkLine } from "../src/lib/check-line.ts";
import { db } from "../src/lib/db.ts";
import type { DecisionResult } from "../src/lib/decide.ts";
import type { Suggestion } from "../src/lib/decision.ts";
import { isOverLimit } from "../src/lib/rate-limit.ts";

// The tests erase their database, so never let them run on any other one.
const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgresql://localhost:5432/callback_checker_test";
assert.match(TEST_URL, /_test$/, "The test database name must end in _test");
process.env.DATABASE_URL = TEST_URL;

const realFetch = globalThis.fetch;

before(async () => {
  await db().query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
  await db().query(await readFile(new URL("../db/schema.sql", import.meta.url), "utf8"));
});
beforeEach(async () => {
  process.env[AI_CONFIG.apiKeyVariable] = "fake-key-for-tests";
  globalThis.fetch = async () => assert.fail("This test should not ask the AI");
  await db().query("TRUNCATE calls, saved_ai_results, request_counts CASCADE");
});
afterEach(() => {
  globalThis.fetch = realFetch;
});
after(() => db().end());

// Helpers. In the demo call the customer speaks on lines 3, 5, 7 and 9.

const THURSDAY = "2027-01-14T18:00:00-05:00";
const FRIDAY = "2027-01-15T19:00:00-05:00";

type Visitor = { id: string; callId: string };

async function newVisitor(): Promise<Visitor> {
  const id = randomUUID();
  return { id, callId: (await loadCall(id)).callId };
}

function result(decision: DecisionResult["decision"], callbackAt: string | null = null): DecisionResult {
  return { decision, callbackAt, quote: null, quoteLineIndex: null, correction: null, source: "ai", notice: null };
}
const confirmed = (time: string) => result("confirmed", time);

/** The customer speaks and the decision arrives at once. */
async function say(visitor: Visitor, line: number, decision: DecisionResult): Promise<CallState> {
  await startLine(visitor.id, visitor.callId, line);
  return recordDecision(visitor.id, visitor.callId, line, decision);
}

function approve(visitor: Visitor, call: CallState, line: number): Promise<CallState> {
  const decision = call.decisions.find(({ lineNumber }) => lineNumber === line);
  assert.ok(decision, `line ${line} has a decision`);
  return approveDecision(visitor.id, visitor.callId, decision.id);
}

async function withApprovedThursday(): Promise<Visitor> {
  const visitor = await newVisitor();
  await approve(visitor, await say(visitor, 3, confirmed(THURSDAY)), 3);
  return visitor;
}

const callbackStatuses = (call: CallState) => call.callbacks.map(({ status }) => status);

function assertBlocked(call: CallState, status: CallState["status"]) {
  assert.equal(call.status, status);
  assert.equal(call.canApprove, false);
  assert.equal(call.canCall, false);
  assert.ok(!callbackStatuses(call).includes("active"), "no active callback");
}

const aiAnswer = (suggestion: Partial<Suggestion>) =>
  Response.json({
    choices: [{ message: { content: JSON.stringify({ quote: "", callbackDate: null, callbackTime: null, ...suggestion }) } }],
  });
const aiConfirmsThursday = () =>
  aiAnswer({ decision: "confirmed", quote: "Thursday at six sounds good.", callbackDate: "2027-01-14", callbackTime: "18:00" });

// The eight rules

test("rule 1: an AI suggestion alone never saves a callback", async () => {
  globalThis.fetch = async () => aiConfirmsThursday();
  const visitor = await newVisitor();
  const call = await checkLine(visitor.id, visitor.callId, 3);
  assert.equal(call.decisions[0].decision, "confirmed");
  assert.equal(call.canApprove, true);
  assert.deepEqual(call.callbacks, []);
});

test("rule 2: only Approve on a confirmed decision saves a callback", async () => {
  const visitor = await newVisitor();
  const pending = await say(visitor, 3, result("pending"));
  await assert.rejects(approve(visitor, pending, 3), ActionError);
  const declined = await say(visitor, 5, result("declined"));
  await assert.rejects(approve(visitor, declined, 5), ActionError);
  assert.deepEqual((await loadCall(visitor.id)).callbacks, []);

  const saved = await approve(visitor, await say(visitor, 7, confirmed(FRIDAY)), 7);
  assert.deepEqual(callbackStatuses(saved), ["active"]);
  assert.equal(new Date(saved.callbacks[0].callbackAt).getTime(), new Date(FRIDAY).getTime());
  assert.equal(saved.canCall, true);
});

for (const decision of ["pending", "declined"] as const) {
  test(`rule 3: ${decision} cancels the saved callback`, async () => {
    const visitor = await withApprovedThursday();
    const call = await say(visitor, 5, result(decision));
    assert.deepEqual(callbackStatuses(call), ["cancelled"]);
    await assert.rejects(requestCall(visitor.id, visitor.callId), ActionError);
  });
}

test("rule 4: a new time cancels the old callback and needs its own approval", async () => {
  const visitor = await withApprovedThursday();
  const moved = await say(visitor, 5, confirmed(FRIDAY));
  assert.deepEqual(callbackStatuses(moved), ["cancelled"]);
  assert.equal(moved.canApprove, true);
  assert.equal(moved.canCall, false);

  const approved = await approve(visitor, moved, 5);
  assert.deepEqual(callbackStatuses(approved), ["cancelled", "active"]);
});

test("rule 4: confirming the same time again keeps the callback", async () => {
  const visitor = await withApprovedThursday();
  const call = await say(visitor, 5, confirmed("2027-01-14T23:00:00Z")); // the same moment in UTC
  assert.deepEqual(callbackStatuses(call), ["active"]);
  assert.equal(call.canCall, true);
});

test("rule 4: the database itself refuses a second active callback", async () => {
  const visitor = await withApprovedThursday();
  await assert.rejects(
    db().query("INSERT INTO callbacks (call_id, decision_id, callback_at) SELECT call_id, decision_id, $2 FROM callbacks WHERE call_id = $1", [visitor.callId, FRIDAY]),
    /one_active_callback_per_call/,
  );
});

test("rule 5: do_not_call cancels the callback and blocks Approve and Call until Reset", async () => {
  const visitor = await withApprovedThursday();
  const call = await say(visitor, 5, result("do_not_call"));
  assertBlocked(call, "do_not_call");
  await assert.rejects(approve(visitor, call, 3), /blocked/);
  await assert.rejects(requestCall(visitor.id, visitor.callId), /blocked/);

  const fresh = await resetCall(visitor.id, "agrees");
  assert.equal(fresh.status, "open");
  assert.notEqual(fresh.callId, visitor.callId);
  assert.deepEqual([fresh.decisions, fresh.callbacks], [[], []]);
});

test("rule 6: a quote that does not match is pending and cannot be approved", async () => {
  globalThis.fetch = async () =>
    aiAnswer({ decision: "confirmed", quote: "Yes, Thursday at 6 PM", callbackDate: "2027-01-14", callbackTime: "18:00" });
  const visitor = await newVisitor();
  const call = await checkLine(visitor.id, visitor.callId, 3);
  assert.equal(call.decisions[0].decision, "pending");
  assert.equal(call.canApprove, false);
  await assert.rejects(approve(visitor, call, 3), ActionError);
});

test("rule 7: a slow, older AI answer does not change a newer decision", async () => {
  const visitor = await newVisitor();
  let answerSlowly: (response: Response) => void = () => {};
  globalThis.fetch = () => new Promise<Response>((resolve) => { answerSlowly = resolve; });
  const slow = checkLine(visitor.id, visitor.callId, 5); // "let me check with my wife"
  await waitFor(async () => (await loadCall(visitor.id)).latestLine === 5);

  await approve(visitor, await say(visitor, 7, confirmed(FRIDAY)), 7);
  answerSlowly(aiAnswer({ decision: "pending", quote: "let me check with my wife" }));
  const call = await slow;

  assert.deepEqual(call.decisions.map(({ lineNumber, decision }) => [lineNumber, decision]), [[5, "pending"], [7, "confirmed"]]);
  assert.deepEqual(callbackStatuses(call), ["active"]);
  assert.equal(call.canCall, true);
});

test("rule 8: when the AI fails or times out, no decision or callback is saved", async () => {
  const failures = [
    async () => new Response("oops", { status: 500 }),
    async () => { throw new DOMException("too slow", "TimeoutError"); },
  ];
  for (const failure of failures) {
    globalThis.fetch = failure;
    const visitor = await newVisitor();
    await assert.rejects(checkLine(visitor.id, visitor.callId, 3), AiError);
    const call = await loadCall(visitor.id);
    assert.deepEqual([call.decisions, call.callbacks], [[], []]);
    assert.equal(call.canApprove, false);
  }
  assert.equal((await db().query("SELECT 1 FROM saved_ai_results")).rowCount, 0);
});

test("rule 8: after a failure on a newer line, the older decision cannot be used", async () => {
  const visitor = await withApprovedThursday();
  globalThis.fetch = async () => new Response("oops", { status: 500 });
  await assert.rejects(checkLine(visitor.id, visitor.callId, 5), AiError);
  await assert.rejects(requestCall(visitor.id, visitor.callId), ActionError);
});

// Opt-outs

test("possible opt-out: do_not_call with a wrong quote blocks everything", async () => {
  const visitor = await withApprovedThursday();
  globalThis.fetch = async () => aiAnswer({ decision: "do_not_call", quote: "Never contact me" });
  const call = await checkLine(visitor.id, visitor.callId, 9);
  assert.equal(call.decisions.at(-1)?.decision, "needs_review");
  assertBlocked(call, "needs_review");
  assert.deepEqual(callbackStatuses(call), ["cancelled"]);
  await assert.rejects(approve(visitor, call, 3), /blocked/);
  await assert.rejects(requestCall(visitor.id, visitor.callId), /blocked/);
});

for (const optOut of ["do_not_call", "needs_review"] as const) {
  test(`${optOut}: a later confirmed line cannot undo it, and the AI is not asked`, async () => {
    const visitor = await newVisitor();
    await say(visitor, 5, result(optOut));
    assertBlocked(await checkLine(visitor.id, visitor.callId, 7), optOut); // fetch would fail the test

    const call = await say(visitor, 7, confirmed(FRIDAY)); // even if a decision still gets through
    assertBlocked(call, optOut);
    await assert.rejects(approve(visitor, call, 7), /blocked/);
  });

  test(`${optOut}: a late answer or a keyword result cannot undo it`, async () => {
    const visitor = await newVisitor();
    await startLine(visitor.id, visitor.callId, 3);
    await startLine(visitor.id, visitor.callId, 5);
    await say(visitor, 7, result(optOut));
    assertBlocked(await recordDecision(visitor.id, visitor.callId, 3, confirmed(THURSDAY)), optOut);
    assertBlocked(await recordDecision(visitor.id, visitor.callId, 5, { ...confirmed(FRIDAY), source: "keyword" }), optOut);
    assertBlocked(await loadCall(visitor.id), optOut); // reloading the page does not undo it either
  });

  test(`${optOut}: it still counts when its own answer arrives late`, async () => {
    const visitor = await newVisitor();
    await startLine(visitor.id, visitor.callId, 5);
    await approve(visitor, await say(visitor, 7, confirmed(FRIDAY)), 7);
    assertBlocked(await recordDecision(visitor.id, visitor.callId, 5, result(optOut)), optOut);
  });
}

test("needs_review can become do_not_call, but never the reverse", async () => {
  const visitor = await newVisitor();
  await say(visitor, 3, result("needs_review"));
  assertBlocked(await say(visitor, 5, result("do_not_call")), "do_not_call");
  assertBlocked(await say(visitor, 7, result("needs_review")), "do_not_call");
});

// Clicks at a bad moment

test("clicking Approve many times at once saves one callback", async () => {
  const visitor = await newVisitor();
  const call = await say(visitor, 3, confirmed(THURSDAY));
  const answers = await Promise.all([1, 2, 3, 4, 5].map(() => approve(visitor, call, 3)));
  for (const answer of answers) assert.deepEqual(callbackStatuses(answer), ["active"]);
  assert.equal((await db().query("SELECT 1 FROM callbacks")).rowCount, 1);
});

test("an old Thursday decision cannot be approved after the customer moves to Friday", async () => {
  const visitor = await newVisitor();
  const thursday = await say(visitor, 3, confirmed(THURSDAY));

  await startLine(visitor.id, visitor.callId, 7); // Friday was said, the AI has not answered yet
  await assert.rejects(approve(visitor, thursday, 3), /something newer/);

  const friday = await recordDecision(visitor.id, visitor.callId, 7, confirmed(FRIDAY));
  await assert.rejects(approve(visitor, friday, 3), /something newer/);
  assert.deepEqual((await loadCall(visitor.id)).callbacks, []);

  const saved = await approve(visitor, friday, 7);
  assert.equal(new Date(saved.callbacks[0].callbackAt).getTime(), new Date(FRIDAY).getTime());
});

test("Approve racing with an opt-out always ends blocked", async () => {
  for (let i = 0; i < 20; i++) {
    const visitor = await newVisitor();
    const call = await say(visitor, 3, confirmed(THURSDAY));
    await Promise.allSettled([approve(visitor, call, 3), say(visitor, 5, result("do_not_call"))]);
    assertBlocked(await loadCall(visitor.id), "do_not_call");
  }
});

test("an answer that arrives after Reset is dropped", async () => {
  const visitor = await newVisitor();
  await startLine(visitor.id, visitor.callId, 3);
  await resetCall(visitor.id, "agrees");
  await assert.rejects(recordDecision(visitor.id, visitor.callId, 3, confirmed(THURSDAY)), /reset/);
  assert.deepEqual((await loadCall(visitor.id)).decisions, []);
});

test("visitors cannot see or change each other's calls", async () => {
  const [anna, ben] = [await newVisitor(), await newVisitor()];
  const call = await say(anna, 3, confirmed(THURSDAY));
  await assert.rejects(approve({ ...ben, callId: anna.callId }, call, 3), ActionError);
  await assert.rejects(approve(ben, call, 3), ActionError);
  await say(ben, 3, result("do_not_call"));
  assert.equal((await loadCall(anna.id)).canApprove, true);
  assert.equal((await loadCall(ben.id)).decisions.length, 1);
});

// Saved AI results

test("a saved AI result is shared between visitors and labeled", async () => {
  let requests = 0;
  globalThis.fetch = async () => { requests++; return aiConfirmsThursday(); };
  const [anna, ben] = [await newVisitor(), await newVisitor()];
  assert.equal((await checkLine(anna.id, anna.callId, 3)).decisions[0].source, "ai");
  assert.equal((await checkLine(ben.id, ben.callId, 3)).decisions[0].source, "saved");
  assert.equal(requests, 1);
});

test("a rate limit uses keyword mode, and that answer is never saved as an AI result", async () => {
  globalThis.fetch = async () => new Response("{}", { status: 429, headers: { "retry-after": "20" } });
  const [anna, ben] = [await newVisitor(), await newVisitor()];
  const limited = (await checkLine(anna.id, anna.callId, 3)).decisions[0];
  assert.equal(limited.source, "keyword");
  assert.match(limited.notice ?? "", /free limit was reached.*20 seconds/);
  assert.equal((await db().query("SELECT 1 FROM saved_ai_results")).rowCount, 0);

  globalThis.fetch = async () => aiConfirmsThursday();
  assert.equal((await checkLine(ben.id, ben.callId, 3)).decisions[0].source, "ai");
});

test("with no key, keyword mode is used and the AI is not asked", async () => {
  delete process.env[AI_CONFIG.apiKeyVariable];
  const visitor = await newVisitor();
  assert.equal((await checkLine(visitor.id, visitor.callId, 3)).decisions[0].source, "keyword");
});

// Request limits

test("each visitor has their own limit, and parallel requests are all counted", async () => {
  const answers = await Promise.all([1, 2, 3, 4, 5].map(() => isOverLimit("visitor:anna", 3, 60)));
  assert.equal(answers.filter((isOver) => isOver).length, 2);
  assert.equal(await isOverLimit("visitor:ben", 3, 60), false);
});

test("after the daily AI limit, keyword mode is used and the AI is not asked", async () => {
  for (let i = 0; i < AI_CONFIG.demoRequestsPerDay; i++) await isOverLimit("ai", AI_CONFIG.demoRequestsPerDay, 86_400);
  const visitor = await newVisitor();
  const decision = (await checkLine(visitor.id, visitor.callId, 3)).decisions[0]; // fetch would fail the test
  assert.equal(decision.source, "keyword");
  assert.match(decision.notice ?? "", /daily AI limit/);
});

test("saved results do not use up the daily AI limit", async () => {
  globalThis.fetch = async () => aiConfirmsThursday();
  for (const visitor of [await newVisitor(), await newVisitor(), await newVisitor()]) {
    await checkLine(visitor.id, visitor.callId, 3);
  }
  assert.equal((await db().query("SELECT count FROM request_counts WHERE key = 'ai'")).rows[0].count, 1);
});

async function waitFor(condition: () => Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("Waited too long");
}
