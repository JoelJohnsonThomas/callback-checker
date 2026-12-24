// Run with: npm run eval:practice   or   npm run eval:final

import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { buildAiRequest } from "../src/lib/ai-classifier.ts";
import { AI_CONFIG } from "../src/lib/ai-config.ts";
import { parseCases, transcriptOf, type EvalCase } from "./cases.ts";
import { describe, runCases, writeReport, type Run } from "./score.ts";

const TOKENS_PER_REQUEST = 1_000; // rounded up from the real requests in step 2
const RESULTS = new URL("results/", import.meta.url);

async function main() {
  const set = process.argv[2];
  if (set !== "practice" && set !== "final") throw new Error('Say which cases to run: "practice" or "final".');

  const practice = await readCases("practice");
  const final = await readCases("final");
  const shared = final.find((a) => practice.some((b) => transcriptOf(a) === transcriptOf(b)));
  if (shared) throw new Error(`"${shared.name}" is in both files. A final case must not be a practice case.`);

  const cases = set === "practice" ? practice : final;
  if (cases.length === 0) throw new Error(`evaluation/${set}.txt has no cases yet.`);
  const apiKey = process.env[AI_CONFIG.apiKeyVariable];
  if (!apiKey) throw new Error(`${AI_CONFIG.apiKeyVariable} is not set, so the AI cannot be evaluated.`);

  // The version is a fingerprint of the instructions, calendar, schema and
  // settings. It changes by itself, so nobody can forget to update it.
  const { model, ...request } = buildAiRequest([]);
  const promptVersion = createHash("sha256").update(JSON.stringify(request)).digest("hex").slice(0, 8);

  // Stay under both limits: requests per minute and tokens per minute.
  const { requestsPerMinute, requestsPerDay, tokensPerMinute } = AI_CONFIG.freeLimits;
  const pauseMs = Math.ceil(60_000 / Math.min(requestsPerMinute, tokensPerMinute / TOKENS_PER_REQUEST));

  console.log(`\n${set.toUpperCase()} cases and the answers you expect:\n`);
  for (const { name, expected, expectedCallbackAt } of cases) {
    console.log(`  ${name}: ${describe(expected, expectedCallbackAt)}`);
  }
  console.log(`\nThis sends ${cases.length} requests to ${AI_CONFIG.providerName} (${model}), prompt version ${promptVersion}.`);
  console.log(`It takes about ${Math.ceil((cases.length * pauseMs) / 1000)} seconds. The free plan allows ${requestsPerDay} requests a day, shared with the demo.`);
  if (set === "final") await warnAboutEarlierRuns(promptVersion);
  if (!(await confirm())) return console.log("Stopped. No requests were sent.");

  const startedAt = new Date();
  const results = await runCases(cases, apiKey, pauseMs, ({ evalCase, ai, aiError }) =>
    console.log(`  ${evalCase.name}: ${ai ? `answered in ${ai.milliseconds} ms` : `FAILED. ${aiError}`}`),
  );
  const run: Run = {
    set, date: startedAt.toISOString(), provider: AI_CONFIG.providerName, model, promptVersion, request, results,
  };

  const report = writeReport(run);
  // The Swedish locale writes local time as 2027-01-12 18:30:00, which sorts well.
  const fileName = `${startedAt.toLocaleString("sv-SE").replace(" ", "_").replaceAll(":", "-")}-${set}`;
  await mkdir(RESULTS, { recursive: true });
  await writeFile(new URL(`${fileName}.json`, RESULTS), JSON.stringify(run, null, 2) + "\n");
  await writeFile(new URL(`${fileName}.txt`, RESULTS), report);
  console.log(`\n${report}\nSaved as evaluation/results/${fileName}.txt and .json`);
}

async function readCases(set: string): Promise<EvalCase[]> {
  try {
    return parseCases(await readFile(new URL(`${set}.txt`, import.meta.url), "utf8"));
  } catch (error) {
    throw new Error(`evaluation/${set}.txt: ${error instanceof Error ? error.message : error}`);
  }
}

/** Final cases are only a fair test if the prompt did not change after seeing them. */
async function warnAboutEarlierRuns(promptVersion: string) {
  const files = (await readdir(RESULTS).catch(() => [])).filter((name) => name.endsWith("-final.json"));
  if (files.length === 0) return;
  const versions = await Promise.all(
    files.map(async (name) => (JSON.parse(await readFile(new URL(name, RESULTS), "utf8")) as Run).promptVersion),
  );
  console.log(`\nThe final cases have been run ${files.length} time(s) before.`);
  if (versions.some((version) => version !== promptVersion)) {
    console.log("WARNING: the prompt has changed since then. If the final results led to that change, this is no longer a fair test.");
  }
}

async function confirm(): Promise<boolean> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  // If the input ends without an answer, treat that as no.
  const closed = new Promise<string>((resolve) => terminal.once("close", () => resolve("")));
  const answer = await Promise.race([terminal.question("\nType yes to start: "), closed]);
  terminal.close();
  return answer.trim().toLowerCase() === "yes";
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
