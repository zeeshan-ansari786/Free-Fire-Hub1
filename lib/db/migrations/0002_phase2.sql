-- Phase 2: performance indexes, saved teams/invites, dispute ageing fields.
CREATE INDEX IF NOT EXISTS tournaments_status_prize_idx ON tournaments (status, prize_pool DESC);
CREATE INDEX IF NOT EXISTS tournaments_status_fee_idx ON tournaments (status, entry_fee);
CREATE INDEX IF NOT EXISTS registrations_pending_idx ON registrations (registered_at DESC) WHERE payment_status = 'pending';
CREATE INDEX IF NOT EXISTS transactions_pending_idx ON transactions (created_at DESC) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS support_tickets_ageing_idx ON support_tickets (status, category, created_at);
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS sla_due_at timestamptz;
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS evidence_path text;
CREATE TABLE IF NOT EXISTS teams (
  id serial PRIMARY KEY,
  name text NOT NULL,
  tag text,
  captain_user_id integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX IF NOT EXISTS teams_captain_idx ON teams (captain_user_id) WHERE deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS team_members (
  id serial PRIMARY KEY,
  team_id integer NOT NULL REFERENCES teams(id),
  user_id integer REFERENCES users(id),
  free_fire_uid text NOT NULL,
  in_game_name text NOT NULL,
  role text NOT NULL DEFAULT 'member',
  status text NOT NULL DEFAULT 'active',
  invite_token_hash text,
  invite_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS team_members_team_uid_unique ON team_members (team_id, free_fire_uid) WHERE status <> 'removed';
CREATE UNIQUE INDEX IF NOT EXISTS team_members_invite_unique ON team_members (invite_token_hash) WHERE invite_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS team_members_user_idx ON team_members (user_id, status);
