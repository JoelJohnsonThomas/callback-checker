-- Safe to run more than once. Run it with: npm run db:setup

-- One row per visitor: the replay they are on now. Reset deletes the row, and
-- everything that belongs to it, then starts a new one.
CREATE TABLE IF NOT EXISTS calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_id uuid NOT NULL UNIQUE,
  reply_id text NOT NULL,
  -- Line number of the newest customer line the server knows about, 0 if none.
  latest_line integer NOT NULL DEFAULT 0,
  -- Anything other than 'open' blocks approvals and calls.
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'needs_review', 'do_not_call')),
  -- Goes up with every change, so the page can ignore an older snapshot.
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- What was decided after each customer line. This is only a record of
-- suggestions. It does not mean that a callback was saved.
CREATE TABLE IF NOT EXISTS decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES calls (id) ON DELETE CASCADE,
  line_number integer NOT NULL,
  decision text NOT NULL
    CHECK (decision IN ('confirmed', 'pending', 'declined', 'do_not_call', 'needs_review')),
  quote text,
  quote_line_index integer,
  callback_at timestamptz,
  source text NOT NULL CHECK (source IN ('ai', 'saved', 'keyword')),
  correction text,
  notice text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (call_id, line_number),
  -- Exactly the confirmed decisions have a time.
  CHECK ((decision = 'confirmed') = (callback_at IS NOT NULL))
);

-- Callbacks the rep approved. A row is written only by the Approve button.
CREATE TABLE IF NOT EXISTS callbacks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES calls (id) ON DELETE CASCADE,
  decision_id uuid NOT NULL REFERENCES decisions (id) ON DELETE CASCADE,
  callback_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The database itself refuses a second active callback for the same customer,
-- even if the application code has a bug.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_callback_per_call
  ON callbacks (call_id) WHERE status = 'active';

-- Real AI answers, shared by all visitors. The hash covers the whole request:
-- model, prompt and transcript.
CREATE TABLE IF NOT EXISTS saved_ai_results (
  request_hash text PRIMARY KEY,
  model text NOT NULL,
  suggestion jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- How many requests were made in one time window, per visitor and for the AI.
CREATE TABLE IF NOT EXISTS request_counts (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL,
  PRIMARY KEY (key, window_start)
);
