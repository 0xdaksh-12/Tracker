CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  google_sub   TEXT UNIQUE NOT NULL,
  email_enc    BYTEA,
  email_iv     BYTEA,
  email_tag    BYTEA,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash   BYTEA PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at   TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_date           DATE NOT NULL,
  done                BOOLEAN NOT NULL DEFAULT FALSE,
  payload_enc         BYTEA NOT NULL,
  payload_iv          BYTEA NOT NULL,
  payload_tag         BYTEA NOT NULL,
  carried_to_task_id  UUID REFERENCES tasks(id) ON DELETE SET NULL,
  carried_over_at     TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tasks_user_date
  ON tasks (user_id, task_date DESC, created_at DESC);
