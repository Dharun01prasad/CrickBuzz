-- Marks commentary written by the LLM (vs. the instant template line), so the UI can label it.
ALTER TABLE balls ADD COLUMN IF NOT EXISTS commentary_ai BOOLEAN NOT NULL DEFAULT FALSE;
