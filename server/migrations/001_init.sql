CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  current_cycle INT NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per loop of a match (the demo match restarts forever; seq keeps increasing across cycles).
CREATE TABLE IF NOT EXISTS match_cycles (
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle      INT NOT NULL,
  meta       JSONB NOT NULL,
  status     TEXT NOT NULL DEFAULT 'live',
  result     TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, cycle)
);

CREATE TABLE IF NOT EXISTS balls (
  match_id     TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq          BIGINT NOT NULL,
  cycle        INT NOT NULL,
  innings      SMALLINT NOT NULL,
  over         SMALLINT NOT NULL,
  ball_in_over SMALLINT NOT NULL,
  legal        BOOLEAN NOT NULL,
  batter       TEXT NOT NULL,
  non_striker  TEXT NOT NULL,
  bowler       TEXT NOT NULL,
  runs_bat     SMALLINT NOT NULL,
  extra_type   TEXT,
  extra_runs   SMALLINT NOT NULL DEFAULT 0,
  wicket_kind  TEXT,
  player_out   TEXT,
  fielder      TEXT,
  total_runs   SMALLINT NOT NULL,
  score        JSONB NOT NULL,
  commentary   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);
CREATE INDEX IF NOT EXISTS balls_cycle_idx ON balls (match_id, cycle, innings, over);

CREATE TABLE IF NOT EXISTS predictions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cycle      INT NOT NULL,
  innings    SMALLINT NOT NULL,
  over       SMALLINT NOT NULL,
  bucket     TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points     SMALLINT,
  actual_runs SMALLINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, user_id, cycle, innings, over)
);
CREATE INDEX IF NOT EXISTS predictions_over_idx ON predictions (match_id, cycle, innings, over);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_recent_idx ON chat_messages (match_id, created_at DESC);

CREATE TABLE IF NOT EXISTS moderation_log (
  id         BIGSERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL,
  user_id    UUID,
  text       TEXT NOT NULL,
  reason     TEXT NOT NULL,
  source     TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle      INT NOT NULL,
  innings    SMALLINT NOT NULL,
  summary    TEXT NOT NULL,
  highlights JSONB NOT NULL,
  source     TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, cycle, innings)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  user_id    UUID REFERENCES users(id) ON DELETE CASCADE,
  match_id   TEXT NOT NULL,
  keys       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
