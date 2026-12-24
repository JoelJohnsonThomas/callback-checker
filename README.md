# Callback Checker

**Live demo: [callback-checker-gamma.vercel.app](https://callback-checker-gamma.vercel.app)**

Independent demo. All calls are fictional.

A web page replays a life insurance sales call line by line. After each customer line, an AI suggests whether the customer agreed to a callback and quotes the exact words that prove it. The rep has to approve before anything is saved.

The four decisions are **confirmed**, **pending**, **declined** and **do not call**.

## The main idea

The AI only suggests. Ordinary code on the server decides what is allowed:

1. The AI never writes to the database.
2. A callback is saved only when the rep approves a confirmed decision.
3. If the customer becomes unsure or declines, the saved callback is cancelled.
4. A new time cancels the old callback and needs its own approval. PostgreSQL refuses a second active callback.
5. An opt-out cancels the callback and blocks approving and calling until Reset.
6. The quote must exactly match a customer line. If not, the decision becomes pending.
7. A slow, older answer cannot replace a newer decision.
8. If the AI fails or times out, the page shows an error and saves nothing.

One exception to rule 6: if the AI suggests an opt-out but its quote does not match, the customer is blocked and marked "Possible opt-out: needs review". Missing a real opt-out is worse than blocking someone by mistake.

## Results

Run once on December 23, 2026, on 12 final cases that were not used to write the prompt:

| Final cases | AI | Keywords |
|---|---|---|
| Right decision | 10/12 | 3/12 |
| Right decision and right time | 9/12 | 3/12 |
| False confirmations (lower is better) | 0/8 | 0/8 |
| Missed opt-outs (lower is better) | 2/3 | 3/3 |
| Right time, when rightly confirmed | 3/4 | none confirmed |

What the AI got wrong:

- **Two soft opt-outs were read as declined.** One customer said "this should be the last time anyone from there phones or writes to me", the other "No check-ins, no reminders, no birthday cards." Declined cancels the callback but does not block later contact, so this is the most serious weakness.
- **One callback had the wrong date.** "This Saturday at one" became Thursday at one.

The keyword classifier suggested pending for 11 of the 12 cases. Its 3 right answers are the 3 pending cases, so it shows little understanding. Its 9 wrong answers were all 4 confirmed cases, both declined cases and all 3 opt-outs.

The 8 practice cases were used to improve the prompt:

| Practice run | Prompt change | Right decision | Right time |
|---|---|---|---|
| 1 | none | 7/8 | 2/2 |
| 2 | call start time on its own line | 7/8 | 1/2 |
| 3 | asking for a specific time counts as agreeing | 8/8 | 1/3 |

Keywords got 3/8 each time. In run 1 the AI could not work out "three hours from now". Run 3 fixed that, but in runs 2 and 3 "Friday" sometimes became Wednesday. I then moved the start time into the calendar. That last version was not run on the practice cases again. It got all four customer lines of the page's main call right, including a Friday, but the final run shows that wrong dates can still happen.

Twenty cases are too few for firm conclusions. Every case, including the wrong answers, is in [`evaluation/results`](evaluation/results).

## Known limits

- The AI can miss an opt-out that is worded politely or indirectly.
- The AI can attach the wrong date to a named weekday, and no code checks for it. The rep must read the date before approving.
- The AI knows when the call started, not how long it has lasted, so "call me in an hour" is counted from the start of the call.
- The exact quote check is strict. A changed apostrophe or capital letter is enough to reject a correct answer.
- The keyword classifier reads mostly the latest customer line and ignores context. It treats "don't call me before noon" as an opt-out.
- The page plays scripted calls only. The Call button is simulated.
- Visitors are told apart by a cookie, so clearing cookies gives a new request limit. A shared daily limit protects the AI quota.

## Run it

You need Node.js 22.18 or newer and PostgreSQL. Create two empty databases, `callback_checker` and `callback_checker_test`, then add this to `.env.local`:

```
DATABASE_URL=postgresql://localhost:5432/callback_checker
GROQ_API_KEY=your key
```

```bash
npm install
npm run db:setup
npm run dev
```

Without a Groq key, the page uses the keyword classifier and says so.

`npm test` runs the automated tests with a simulated AI. `npm run eval:practice` and `npm run eval:final` send real requests and ask for confirmation first.

## How it is built

Next.js, TypeScript, Tailwind CSS, PostgreSQL, Zod, and `gpt-oss-120b` on Groq. Good places to start reading:

- [`src/lib/call-store.ts`](src/lib/call-store.ts): the approval, cancelling and opt-out rules
- [`src/lib/decide.ts`](src/lib/decide.ts): AI, saved result or keywords
- [`src/lib/ai-classifier.ts`](src/lib/ai-classifier.ts): the prompt and the request
- [`tests/rules.test.ts`](tests/rules.test.ts): a test for every rule

## How AI tools were used

I set the requirements, the safety rules and the plan. AI tools helped write the code and tests, step by step, and helped draft the evaluation cases. The first set of final cases was replaced before the final run because it had been seen while the prompt was still changing. A separate AI pass answered the new set without seeing the expected answers, and agreed with all 12.
