# Callback Checker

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

**The evaluation has not been run yet.** Results for the practice and final test cases will be added here, including every wrong answer.

So far the AI has only been tried on the page's own scripted calls. It got all four customer lines of the main call right in two separate runs, and the three other replies right in one run. The keyword classifier also got the four main lines right, so these calls are too easy to show that the AI is better.

## Known limits

- The AI is told the date of the call but not the time, so it cannot work out "call me in an hour".
- The exact quote check is strict. A changed apostrophe or capital letter is enough to reject a correct answer.
- The keyword classifier reads only the latest customer line and ignores context. It treats "don't call me before noon" as an opt-out.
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

I set the requirements, the safety rules and the plan. AI tools helped write the code and tests, step by step, and helped draft the evaluation cases.
