// Every change to a customer's call, decisions and callbacks happens here, on
// the server. The page only shows the CallState that these functions return.
//
// Each change first locks the customer's row (SELECT ... FOR UPDATE). Two
// requests for the same customer therefore run one after the other, and the
// second one sees what the first one did.

import type { PoolClient } from "pg";
import { buildCall, type ReplyId } from "./call-script.ts";
import { transaction } from "./db.ts";
import type { DecisionResult } from "./decide.ts";

export type CallStatus = "open" | "needs_review" | "do_not_call";
export type DecisionRecord = DecisionResult & { id: string; lineNumber: number };
export type Callback = { id: string; callbackAt: string; status: "active" | "cancelled" };

export type CallState = {
  callId: string;
  version: number;
  replyId: ReplyId;
  latestLine: number; // newest customer line the server knows about, 0 if none
  status: CallStatus;
  decisions: DecisionRecord[]; // in the order of the call
  callbacks: Callback[]; // oldest first
  canApprove: boolean;
  canCall: boolean;
};

/** An action the rules do not allow. The message is safe to show on the page. */
export class ActionError extends Error {}

/** Returns the visitor's current call, creating one on their first visit. */
export async function loadCall(visitorId: string): Promise<CallState> {
  return transaction((client) => findOrCreateCall(client, visitorId, "agrees"));
}

/** The only way to clear an opt-out: delete the call and start a new one. */
export async function resetCall(visitorId: string, replyId: ReplyId): Promise<CallState> {
  return transaction(async (client) => {
    await client.query("DELETE FROM calls WHERE visitor_id = $1", [visitorId]);
    return findOrCreateCall(client, visitorId, replyId);
  });
}

/**
 * Notes that the customer has spoken, before the AI is asked. From this moment
 * the previous decision is out of date and can no longer be approved.
 */
export async function startLine(visitorId: string, callId: string, lineNumber: number): Promise<CallState> {
  return changeCall(visitorId, callId, async (client, call) => {
    if (buildCall(call.replyId)[lineNumber - 1]?.speaker !== "customer") {
      throw new ActionError("A decision needs a customer line.");
    }
    await client.query("UPDATE calls SET latest_line = GREATEST(latest_line, $2) WHERE id = $1", [callId, lineNumber]);
  });
}

/** Adds a decision to the history and applies it. It can cancel a callback but never save one. */
export async function recordDecision(
  visitorId: string,
  callId: string,
  lineNumber: number,
  result: DecisionResult,
): Promise<CallState> {
  return changeCall(visitorId, callId, async (client, call) => {
    const inserted = await client.query(
      `INSERT INTO decisions
         (call_id, line_number, decision, quote, quote_line_index, callback_at, source, correction, notice)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (call_id, line_number) DO NOTHING`,
      [callId, lineNumber, result.decision, result.quote, result.quoteLineIndex, result.callbackAt,
        result.source, result.correction, result.notice],
    );
    if (inserted.rowCount === 0) return; // this line already has its decision

    // An opt-out counts even if its answer arrives late, because the customer
    // did say it. needs_review can become do_not_call, but never the reverse.
    if (result.decision === "do_not_call" || result.decision === "needs_review") {
      if (call.status !== "do_not_call") {
        await client.query("UPDATE calls SET status = $2 WHERE id = $1", [callId, result.decision]);
      }
      await cancelActiveCallback(client, callId);
      return;
    }

    // Any other late answer is kept in the history and changes nothing else.
    if (lineNumber < call.latestLine) return;

    // Unsure, declined or a different time: the saved callback no longer
    // stands. Confirming the same time again keeps it.
    const active = activeCallback(call);
    if (active && !isSameTime(active.callbackAt, result.callbackAt)) {
      await cancelActiveCallback(client, callId);
    }
  });
}

/** Saves a callback. Called only when the rep clicks Approve. */
export async function approveDecision(visitorId: string, callId: string, decisionId: string): Promise<CallState> {
  return changeCall(visitorId, callId, async (client, call) => {
    const decision = call.decisions.find(({ id }) => id === decisionId);
    if (call.status !== "open") {
      throw new ActionError("Approval is blocked because the customer may have asked for no more contact.");
    }
    if (!decision) throw new ActionError("That decision is not part of this call.");
    if (decision.lineNumber !== call.latestLine) {
      throw new ActionError("The customer has said something newer, so this decision can no longer be approved.");
    }
    if (decision.decision !== "confirmed") throw new ActionError("Only a confirmed decision can be approved.");
    if (activeCallback(call)) return; // a second click: this time is already saved

    await client.query("INSERT INTO callbacks (call_id, decision_id, callback_at) VALUES ($1, $2, $3)", [
      callId, decision.id, decision.callbackAt,
    ]);
  });
}

/** Checks that calling is allowed. This demo stops there and never dials. */
export async function requestCall(visitorId: string, callId: string): Promise<CallState> {
  return changeCall(visitorId, callId, async (_client, call) => {
    if (call.status !== "open") {
      throw new ActionError("Calling is blocked because the customer may have asked for no more contact.");
    }
    if (!call.canCall) throw new ActionError("Calling needs an approved callback that is still up to date.");
  });
}

// Helpers

type CallRow = { id: string; version: number; reply_id: ReplyId; latest_line: number; status: CallStatus };

/** Locks the call, runs one change, and returns the new state. An error undoes everything. */
async function changeCall(
  visitorId: string,
  callId: string,
  change: (client: PoolClient, call: CallState) => Promise<void>,
): Promise<CallState> {
  return transaction(async (client) => {
    const { rows } = await client.query<CallRow>(
      "SELECT * FROM calls WHERE id = $1 AND visitor_id = $2 FOR UPDATE",
      [callId, visitorId],
    );
    if (rows.length === 0) throw new ActionError("This call was reset. Reload the page to continue.");

    await change(client, await readState(client, rows[0]));
    const updated = await client.query<CallRow>(
      "UPDATE calls SET version = version + 1 WHERE id = $1 RETURNING *",
      [callId],
    );
    return readState(client, updated.rows[0]);
  });
}

async function findOrCreateCall(client: PoolClient, visitorId: string, replyId: ReplyId): Promise<CallState> {
  await client.query("INSERT INTO calls (visitor_id, reply_id) VALUES ($1, $2) ON CONFLICT (visitor_id) DO NOTHING", [
    visitorId, replyId,
  ]);
  const { rows } = await client.query<CallRow>("SELECT * FROM calls WHERE visitor_id = $1", [visitorId]);
  return readState(client, rows[0]);
}

async function readState(client: PoolClient, call: CallRow): Promise<CallState> {
  const decisionRows = await client.query("SELECT * FROM decisions WHERE call_id = $1 ORDER BY line_number", [call.id]);
  const callbackRows = await client.query("SELECT * FROM callbacks WHERE call_id = $1 ORDER BY created_at", [call.id]);

  const decisions: DecisionRecord[] = decisionRows.rows.map((row) => ({
    id: row.id,
    lineNumber: row.line_number,
    decision: row.decision,
    quote: row.quote,
    quoteLineIndex: row.quote_line_index,
    callbackAt: row.callback_at?.toISOString() ?? null,
    source: row.source,
    correction: row.correction,
    notice: row.notice,
  }));
  const callbacks: Callback[] = callbackRows.rows.map((row) => ({
    id: row.id,
    callbackAt: row.callback_at.toISOString(),
    status: row.status,
  }));

  // While the newest line has no decision yet, neither button may work.
  const newest = decisions.find((decision) => decision.lineNumber === call.latest_line);
  const isReady = call.status === "open" && newest !== undefined;
  const hasCallback = callbacks.some((callback) => callback.status === "active");

  return {
    callId: call.id,
    version: call.version,
    replyId: call.reply_id,
    latestLine: call.latest_line,
    status: call.status,
    decisions,
    callbacks,
    canApprove: isReady && newest.decision === "confirmed" && !hasCallback,
    canCall: isReady && hasCallback,
  };
}

function activeCallback(call: CallState): Callback | undefined {
  return call.callbacks.find((callback) => callback.status === "active");
}

async function cancelActiveCallback(client: PoolClient, callId: string): Promise<void> {
  await client.query("UPDATE callbacks SET status = 'cancelled' WHERE call_id = $1 AND status = 'active'", [callId]);
}

function isSameTime(a: string, b: string | null): boolean {
  return b !== null && new Date(a).getTime() === new Date(b).getTime();
}
