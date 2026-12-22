-- Who asked (an opaque agent session id) and the trace a card is about, and where each notice goes.
ALTER TABLE cards ADD COLUMN origin TEXT;
ALTER TABLE cards ADD COLUMN trace_id TEXT;
ALTER TABLE cards ADD COLUMN observation_id TEXT;

-- One notices row per destination of an answer: the card's callback_url, the routine or Langfuse.
ALTER TABLE notices ADD COLUMN target TEXT NOT NULL DEFAULT 'callback' CHECK (target IN ('callback', 'routine', 'langfuse'));
-- The desk's page for the card, taken from the request that stored the answer: the cron has no request.
ALTER TABLE notices ADD COLUMN card_url TEXT;
