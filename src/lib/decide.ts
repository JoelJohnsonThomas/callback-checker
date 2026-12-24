// Chooses where a decision comes from: the AI, a saved AI result, or the
// keyword classifier. Every path ends in checkSuggestion().

import { createHash } from "node:crypto";
import { AI_CONFIG } from "./ai-config.ts";
import { askAi, buildAiRequest, RateLimitError } from "./ai-classifier.ts";
import type { CallLine } from "./call-script.ts";
import { db } from "./db.ts";
import { checkSuggestion, suggestionSchema, type CheckedDecision, type Suggestion } from "./decision.ts";
import { classifyByKeywords } from "./keyword-classifier.ts";
import { isOverLimit } from "./rate-limit.ts";

const DAY_SECONDS = 24 * 60 * 60;

export type DecisionSource = "ai" | "saved" | "keyword";
export type DecisionResult = CheckedDecision & { source: DecisionSource; notice: string | null };

export async function decide(playedLines: CallLine[]): Promise<DecisionResult> {
  const apiKey = process.env[AI_CONFIG.apiKeyVariable];
  if (!apiKey) return decideByKeywords(playedLines, "No AI key is set.");

  const requestHash = createHash("sha256").update(JSON.stringify(buildAiRequest(playedLines))).digest("hex");
  const saved = await findSavedResult(requestHash);
  if (saved) return { ...checkSuggestion(saved, playedLines), source: "saved", notice: null };

  if (await isOverLimit("ai", AI_CONFIG.demoRequestsPerDay, DAY_SECONDS)) {
    return decideByKeywords(playedLines, "This demo's daily AI limit was reached.");
  }

  try {
    const suggestion = await askAi(playedLines, apiKey);
    await saveResult(requestHash, suggestion);
    return { ...checkSuggestion(suggestion, playedLines), source: "ai", notice: null };
  } catch (error) {
    // Only a rate limit falls back to keywords. Any other failure is passed on
    // and shown as an error, with no decision at all.
    if (!(error instanceof RateLimitError)) throw error;
    return decideByKeywords(playedLines, rateLimitNotice(error.retryAfterSeconds));
  }
}

// Saved results hold only real AI answers, never keyword answers. The hash
// covers the model, the prompt and the transcript, so changing any of them
// asks the AI again. What is saved is the raw suggestion: checkSuggestion()
// still runs on it every time.

async function findSavedResult(requestHash: string): Promise<Suggestion | null> {
  const { rows } = await db().query("SELECT suggestion FROM saved_ai_results WHERE request_hash = $1", [requestHash]);
  return rows.length > 0 ? suggestionSchema.parse(rows[0].suggestion) : null;
}

async function saveResult(requestHash: string, suggestion: Suggestion): Promise<void> {
  await db().query(
    `INSERT INTO saved_ai_results (request_hash, model, suggestion) VALUES ($1, $2, $3)
     ON CONFLICT (request_hash) DO NOTHING`,
    [requestHash, AI_CONFIG.model, suggestion],
  );
}

function decideByKeywords(playedLines: CallLine[], reason: string): DecisionResult {
  return {
    ...checkSuggestion(classifyByKeywords(playedLines), playedLines),
    source: "keyword",
    notice: `${reason} A simple keyword classifier made this decision, not the AI.`,
  };
}

function rateLimitNotice(seconds: number | null): string {
  const reached = `${AI_CONFIG.providerName}'s free limit was reached.`;
  if (seconds === null) return `${reached} Try again later.`;
  if (seconds < 90) return `${reached} The AI should be back in about ${seconds} seconds.`;
  return `${reached} The AI should be back in about ${Math.ceil(seconds / 60)} minutes.`;
}
