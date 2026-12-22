-- FREARENA baseline (pre-hardening schema). Idempotent: safe on an existing
-- database created by the old `drizzle-kit push` flow and on a fresh one.
-- Applied by lib/db/scripts/migrate.mjs inside a transaction; never edit a
-- migration after it has been applied anywhere — add a new numbered file.

CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  username text NOT NULL UNIQUE,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  free_fire_uid text NOT NULL,
  in_game_name text NOT NULL,
  whatsapp_number text NOT NULL,
  is_admin boolean NOT NULL DEFAULT false,
  is_banned boolean NOT NULL DEFAULT false,
  is_verified boolean NOT NULL DEFAULT false,
  wallet_balance integer NOT NULL DEFAULT 0,
  total_earnings integer NOT NULL DEFAULT 0,
  global_rank integer NOT NULL DEFAULT 0,
  matches_played integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_otp (
  id serial PRIMARY KEY,
  email text NOT NULL,
  otp_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  resend_count integer NOT NULL DEFAULT 0,
  pending_data text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tournaments (
  id serial PRIMARY KEY,
  title text NOT NULL,
  description text,
  prize_pool integer NOT NULL DEFAULT 0,
  entry_fee integer NOT NULL DEFAULT 0,
  start_date_time timestamptz NOT NULL,
  max_slots integer NOT NULL,
  filled_slots integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'upcoming',
  room_id text,
  room_password text,
  map_name text NOT NULL DEFAULT 'Bermuda',
  game_mode text NOT NULL DEFAULT 'squad',
  banner_url text,
  per_kill_prize integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS registrations (
  id serial PRIMARY KEY,
  tournament_id integer NOT NULL REFERENCES tournaments(id),
  user_id integer NOT NULL REFERENCES users(id),
  payment_status text NOT NULL DEFAULT 'pending',
  payment_screenshot_url text,
  transaction_id text,
  admin_note text,
  team_members json,
  registered_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transactions (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  type text NOT NULL,
  amount integer NOT NULL,
  status text NOT NULL DEFAULT 'completed',
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS leaderboard (
  id serial PRIMARY KEY,
  tournament_id integer NOT NULL REFERENCES tournaments(id),
  user_id integer NOT NULL REFERENCES users(id),
  rank integer NOT NULL DEFAULT 0,
  kills integer NOT NULL DEFAULT 0,
  placement integer NOT NULL DEFAULT 0,
  total_points integer NOT NULL DEFAULT 0,
  prize integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id serial PRIMARY KEY,
  type text NOT NULL DEFAULT 'system',
  title text NOT NULL,
  message text NOT NULL,
  tournament_id integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reports (
  id serial PRIMARY KEY,
  reporter_user_id integer NOT NULL REFERENCES users(id),
  reported_user_id integer NOT NULL REFERENCES users(id),
  tournament_id integer NOT NULL REFERENCES tournaments(id),
  reason text NOT NULL,
  description text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_config (
  id serial PRIMARY KEY,
  key text NOT NULL UNIQUE,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "session" (
  sid varchar NOT NULL PRIMARY KEY,
  sess json NOT NULL,
  expire timestamp(6) NOT NULL
);
CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" (expire);
