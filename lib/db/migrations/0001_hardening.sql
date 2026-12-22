-- FREARENA production hardening: constraints, indexes, audit/idempotency/
-- support/LFT tables, soft-delete, ledger fields.
--
-- PREFLIGHT on a database with existing data (unique indexes will fail
-- loudly — by design — if duplicates exist; resolve them manually, this
-- migration never deletes user/financial/history rows):
--   SELECT lower(email), count(*) FROM users GROUP BY 1 HAVING count(*) > 1;
--   SELECT lower(username), count(*) FROM users GROUP BY 1 HAVING count(*) > 1;
--   SELECT free_fire_uid, count(*) FROM users GROUP BY 1 HAVING count(*) > 1;
--   SELECT tournament_id, user_id, count(*) FROM registrations
--     WHERE payment_status <> 'rejected' GROUP BY 1,2 HAVING count(*) > 1;
--   SELECT tournament_id, user_id, count(*) FROM leaderboard GROUP BY 1,2 HAVING count(*) > 1;
-- Check constraints are added NOT VALID: enforced for new/updated rows
-- immediately; run VALIDATE CONSTRAINT after cleaning legacy rows.

-- ── users ────────────────────────────────────────────────────────────────
ALTER TABLE users ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'player';
ALTER TABLE users ADD COLUMN IF NOT EXISTS ban_reason text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_until timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
UPDATE users SET role = 'admin' WHERE is_admin AND role = 'player';

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique ON users (lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_unique ON users (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS users_ff_uid_live_unique ON users (free_fire_uid) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS users_global_rank_idx ON users (global_rank);
CREATE INDEX IF NOT EXISTS users_created_at_idx ON users (created_at);

-- ── email_otp ────────────────────────────────────────────────────────────
ALTER TABLE email_otp ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'register';
ALTER TABLE email_otp ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE email_otp ADD COLUMN IF NOT EXISTS last_sent_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE email_otp ADD COLUMN IF NOT EXISTS consumed_at timestamptz;
-- OTP rows are ephemeral credentials; keep only the newest per email+purpose.
DELETE FROM email_otp a USING email_otp b
  WHERE a.email = b.email AND a.purpose = b.purpose AND a.id < b.id;
CREATE UNIQUE INDEX IF NOT EXISTS email_otp_email_purpose_unique ON email_otp (email, purpose);
CREATE INDEX IF NOT EXISTS email_otp_expires_idx ON email_otp (expires_at);

-- ── tournaments ──────────────────────────────────────────────────────────
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS rules text;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS registration_deadline timestamptz;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS organizer_id integer REFERENCES users(id);
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS requires_check_in boolean NOT NULL DEFAULT false;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS results_verified_at timestamptz;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS tournaments_status_start_idx ON tournaments (status, start_date_time);
CREATE INDEX IF NOT EXISTS tournaments_organizer_idx ON tournaments (organizer_id);
CREATE INDEX IF NOT EXISTS tournaments_mode_map_idx ON tournaments (game_mode, map_name);

-- ── registrations ────────────────────────────────────────────────────────
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS registration_status text NOT NULL DEFAULT 'confirmed';
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS payment_proof_path text;
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS team_name text;
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS amount_paid integer NOT NULL DEFAULT 0;
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS refunded_amount integer NOT NULL DEFAULT 0;
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS idempotency_key text;
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS waitlist_position integer;
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS checked_in_at timestamptz;
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
UPDATE registrations SET registration_status = 'rejected'
  WHERE payment_status = 'rejected' AND registration_status = 'confirmed';
-- Best-effort backfill of what a verified registrant actually paid
-- (entry fee x team size as recorded at registration time).
UPDATE registrations r SET amount_paid = t.entry_fee *
    GREATEST(1, COALESCE(json_array_length(r.team_members), 1))
  FROM tournaments t
  WHERE t.id = r.tournament_id AND r.payment_status = 'verified'
    AND r.amount_paid = 0 AND t.entry_fee > 0;
CREATE UNIQUE INDEX IF NOT EXISTS registrations_active_unique
  ON registrations (tournament_id, user_id)
  WHERE registration_status IN ('confirmed','waitlisted');
CREATE UNIQUE INDEX IF NOT EXISTS registrations_idempotency_unique
  ON registrations (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS registrations_tournament_status_idx ON registrations (tournament_id, registration_status);
CREATE INDEX IF NOT EXISTS registrations_user_idx ON registrations (user_id, registered_at);
CREATE INDEX IF NOT EXISTS registrations_payment_status_idx ON registrations (payment_status);

-- ── transactions (append-only ledger) ────────────────────────────────────
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'INR';
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reference text;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS idempotency_key text;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS balance_after integer;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS related_tournament_id integer REFERENCES tournaments(id);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS related_registration_id integer REFERENCES registrations(id);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS actor_user_id integer REFERENCES users(id);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reversal_of_id integer REFERENCES transactions(id);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS proof_path text;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS metadata jsonb;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS processed_by integer REFERENCES users(id);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS processed_at timestamptz;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
CREATE UNIQUE INDEX IF NOT EXISTS transactions_reference_unique
  ON transactions (reference) WHERE reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS transactions_idempotency_unique
  ON transactions (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS transactions_user_created_idx ON transactions (user_id, created_at);
CREATE INDEX IF NOT EXISTS transactions_type_status_idx ON transactions (type, status);
CREATE INDEX IF NOT EXISTS transactions_tournament_idx ON transactions (related_tournament_id);

-- ── leaderboard ──────────────────────────────────────────────────────────
ALTER TABLE leaderboard ADD COLUMN IF NOT EXISTS placement_points integer NOT NULL DEFAULT 0;
ALTER TABLE leaderboard ADD COLUMN IF NOT EXISTS kill_points integer NOT NULL DEFAULT 0;
ALTER TABLE leaderboard ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'unverified';
ALTER TABLE leaderboard ADD COLUMN IF NOT EXISTS evidence_url text;
ALTER TABLE leaderboard ADD COLUMN IF NOT EXISTS settled_at timestamptz;
ALTER TABLE leaderboard ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE leaderboard ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
UPDATE leaderboard SET kill_points = kills,
  placement_points = CASE
    WHEN placement = 1 THEN 12 WHEN placement = 2 THEN 8 WHEN placement = 3 THEN 6
    WHEN placement BETWEEN 4 AND 6 THEN 4 WHEN placement BETWEEN 7 AND 10 THEN 2
    WHEN placement BETWEEN 11 AND 15 THEN 1 ELSE 0 END
  WHERE placement_points = 0 AND kill_points = 0;
CREATE UNIQUE INDEX IF NOT EXISTS leaderboard_tournament_user_unique ON leaderboard (tournament_id, user_id);
CREATE INDEX IF NOT EXISTS leaderboard_tournament_rank_idx ON leaderboard (tournament_id, rank);
CREATE INDEX IF NOT EXISTS leaderboard_user_idx ON leaderboard (user_id, created_at);

-- ── notifications ────────────────────────────────────────────────────────
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS user_id integer REFERENCES users(id);
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS action_url text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS read_at timestamptz;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS dedupe_key text;
-- Orphan tournament references would block the FK; detach them (broadcast stays).
UPDATE notifications n SET tournament_id = NULL
  WHERE tournament_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM tournaments t WHERE t.id = n.tournament_id);
DO $$ BEGIN
  ALTER TABLE notifications ADD CONSTRAINT notifications_tournament_fk
    FOREIGN KEY (tournament_id) REFERENCES tournaments(id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_unique
  ON notifications (dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON notifications (user_id, created_at);
CREATE INDEX IF NOT EXISTS notifications_created_idx ON notifications (created_at);
CREATE INDEX IF NOT EXISTS notifications_tournament_idx ON notifications (tournament_id);

CREATE TABLE IF NOT EXISTS notification_reads (
  id serial PRIMARY KEY,
  notification_id integer NOT NULL REFERENCES notifications(id),
  user_id integer NOT NULL REFERENCES users(id),
  read_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS notification_reads_unique ON notification_reads (notification_id, user_id);
CREATE INDEX IF NOT EXISTS notification_reads_user_idx ON notification_reads (user_id);

-- ── reports ──────────────────────────────────────────────────────────────
ALTER TABLE reports ALTER COLUMN tournament_id DROP NOT NULL;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS evidence_url text;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS resolution text;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS resolved_by integer REFERENCES users(id);
ALTER TABLE reports ADD COLUMN IF NOT EXISTS resolved_at timestamptz;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS reports_status_created_idx ON reports (status, created_at);
CREATE INDEX IF NOT EXISTS reports_reported_idx ON reports (reported_user_id);
CREATE INDEX IF NOT EXISTS reports_reporter_idx ON reports (reporter_user_id);

-- ── admin_config ─────────────────────────────────────────────────────────
ALTER TABLE admin_config ADD COLUMN IF NOT EXISTS updated_by integer REFERENCES users(id);

-- ── new platform tables ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_logs (
  id serial PRIMARY KEY,
  actor_user_id integer REFERENCES users(id),
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  before jsonb,
  after jsonb,
  reason text,
  ip text,
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_actor_created_idx ON audit_logs (actor_user_id, created_at);
CREATE INDEX IF NOT EXISTS audit_logs_entity_idx ON audit_logs (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS audit_logs_action_created_idx ON audit_logs (action, created_at);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  id serial PRIMARY KEY,
  scope text NOT NULL,
  key text NOT NULL,
  user_id integer REFERENCES users(id),
  request_hash text NOT NULL,
  response_status integer,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idempotency_scope_key_unique ON idempotency_keys (scope, key);
CREATE INDEX IF NOT EXISTS idempotency_expires_idx ON idempotency_keys (expires_at);

CREATE TABLE IF NOT EXISTS support_tickets (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  subject text NOT NULL,
  category text NOT NULL DEFAULT 'general',
  status text NOT NULL DEFAULT 'open',
  tournament_id integer REFERENCES tournaments(id),
  assigned_to integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_tickets_user_idx ON support_tickets (user_id, created_at);
CREATE INDEX IF NOT EXISTS support_tickets_status_idx ON support_tickets (status, created_at);

CREATE TABLE IF NOT EXISTS support_messages (
  id serial PRIMARY KEY,
  ticket_id integer NOT NULL REFERENCES support_tickets(id),
  author_user_id integer NOT NULL REFERENCES users(id),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_messages_ticket_idx ON support_messages (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS looking_for_team (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  tournament_id integer REFERENCES tournaments(id),
  mode text NOT NULL DEFAULT 'squad',
  role text,
  rank text,
  availability text,
  message text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open',
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lft_status_expires_idx ON looking_for_team (status, expires_at);
CREATE INDEX IF NOT EXISTS lft_user_idx ON looking_for_team (user_id);
CREATE INDEX IF NOT EXISTS lft_tournament_idx ON looking_for_team (tournament_id);

-- ── check constraints (NOT VALID: enforced on new writes immediately) ────
DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT users_wallet_nonneg CHECK (wallet_balance >= 0) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT users_earnings_nonneg CHECK (total_earnings >= 0) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT users_matches_nonneg CHECK (matches_played >= 0) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT users_role_valid
    CHECK (role IN ('player','organizer','admin','moderator','support','finance')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE tournaments ADD CONSTRAINT tournaments_money_nonneg
    CHECK (prize_pool >= 0 AND entry_fee >= 0 AND per_kill_prize >= 0) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE tournaments ADD CONSTRAINT tournaments_slots_valid
    CHECK (max_slots > 0 AND filled_slots >= 0 AND filled_slots <= max_slots) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE tournaments ADD CONSTRAINT tournaments_status_valid
    CHECK (status IN ('draft','upcoming','ongoing','completed','cancelled')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE tournaments ADD CONSTRAINT tournaments_mode_valid
    CHECK (game_mode IN ('solo','duo','squad')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE registrations ADD CONSTRAINT registrations_amounts_nonneg
    CHECK (amount_paid >= 0 AND refunded_amount >= 0 AND refunded_amount <= amount_paid) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE registrations ADD CONSTRAINT registrations_status_valid
    CHECK (registration_status IN ('confirmed','waitlisted','cancelled','rejected','kicked')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE registrations ADD CONSTRAINT registrations_payment_valid
    CHECK (payment_status IN ('pending','verified','free','rejected','refunded')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE transactions ADD CONSTRAINT transactions_amount_nonneg CHECK (amount >= 0) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE transactions ADD CONSTRAINT transactions_status_valid
    CHECK (status IN ('pending','completed','rejected','reversed')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE transactions ADD CONSTRAINT transactions_type_valid
    CHECK (type IN ('deposit','withdrawal','entry_fee','refund','prize','admin_credit','admin_debit')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE leaderboard ADD CONSTRAINT leaderboard_values_nonneg
    CHECK (rank >= 0 AND kills >= 0 AND kills <= 100 AND placement >= 0 AND total_points >= 0 AND prize >= 0) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE leaderboard ADD CONSTRAINT leaderboard_verification_valid
    CHECK (verification_status IN ('unverified','verified','disputed')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE reports ADD CONSTRAINT reports_not_self CHECK (reporter_user_id <> reported_user_id) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE reports ADD CONSTRAINT reports_status_valid
    CHECK (status IN ('pending','under_review','resolved','dismissed')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE support_tickets ADD CONSTRAINT support_tickets_status_valid
    CHECK (status IN ('open','in_progress','waiting_user','resolved','closed')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE looking_for_team ADD CONSTRAINT lft_mode_valid CHECK (mode IN ('solo','duo','squad')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE looking_for_team ADD CONSTRAINT lft_status_valid CHECK (status IN ('open','closed')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
