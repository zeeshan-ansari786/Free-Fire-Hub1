# FREARENA Deployment Guide

## Index

| No. | Title                         | Description                         | Page/Section |
| --- | ----------------------------- | ----------------------------------- | ------------ |
| 1   | Architecture options          | Where each component can run        | §1           |
| 2   | Environment variables         | Complete configuration table        | §2           |
| 3   | Local and Docker runs         | Compose topology and ports          | §3           |
| 4   | Migrations and seeding        | Safe schema/data steps              | §4           |
| 5   | Backup and restore            | Protecting player and money data    | §5           |
| 6   | Rollback                      | Reverting a bad release             | §6           |
| 7   | Monitoring and logging        | Health, alerts, audit               | §7           |
| 8   | HTTPS and domain              | TLS, cookies, headers               | §8           |
| 9   | Scaling                       | Sessions, uploads, worker, database | §9           |
| 10  | Payment compliance blocker    | Why money stays off                 | §10          |
| 11  | Acceptance checklist template | Go/no-go evidence per release       | §11          |
| 12  | Render free staging           | Blueprint, limits and exact steps   | §12          |
| 13  | Vercel Hobby staging          | Function, Neon DB, env and steps    | §13          |

> Status: deployment assets (Dockerfiles, Compose, CI, Render Blueprint) exist on this branch; **ready for staging only** (free/synthetic, `REAL_MONEY_ENABLED=false`). Zeeshan switched the free staging target to **Vercel Hobby** on 17 Dec 2026 after Render required a card and Replit sign-in stalled; no paid plan/card/upgrade is approved. Docker builds are unproven locally (Docker unavailable; CI is the intended proof, no CI run evidenced yet). Real-money features stay disabled until §10 is cleared.

## 1. Architecture options

| Option                                             | Shape                                                                      | When it fits                              | Watch-outs                                                                     |
| -------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------ |
| A. Single VPS + Docker Compose (recommended first) | nginx/web + API + PostgreSQL containers on one host, TLS via reverse proxy | Lowest cost/complexity for launch traffic | Host is a single point of failure; backups must leave the host                 |
| B. Managed containers + managed PostgreSQL         | Web/API images on a container platform, managed DB, object storage         | Scale-out, managed backups/PITR           | Scheduler must be single-runner; uploads must move to object storage           |
| C. Static hosting + separate API host              | Web on CDN/static host, API + DB elsewhere                                 | Fast global web delivery                  | Must keep one public origin (proxy `/api`) or solve CORS/CSRF/cookies properly |
| D. Replit (current origin)                         | Autoscale artifacts with workspace proxy                                   | Prototyping only                          | Local-disk uploads and in-process scheduler conflict with autoscale (BE-017)   |

Images: `Dockerfile.web` (Vite build → nginx, SPA fallback, `/api` proxy, security headers) and `Dockerfile.api` (pnpm frozen install → esbuild bundle → non-root Node runtime with healthcheck). `docker-compose.yml` wires web + API + PostgreSQL with healthchecks and named volumes.

## 2. Environment variables

Copy `.env.example` to `.env` (never commit `.env`). Variables marked "Planned" (`APP_URL`, `UPLOAD_DIR`) are **not read by current code** — do not rely on them until the owning change lands. `REAL_MONEY_ENABLED`, `CORS_ORIGINS`, and `SEED_ADMIN_*` are read by current code (legacy `ADMIN_SEED_*` seed names still accepted).

| Variable                                                                                                    | Required           | Used by                           | Notes                                                                                                      |
| ----------------------------------------------------------------------------------------------------------- | ------------------ | --------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                                                                  | Yes (prod)         | API, web build                    | `production` enables secure cookies; misconfiguration weakens them                                         |
| `PORT`                                                                                                      | Yes                | API (`8080` in Compose), Vite dev | API refuses to start without a valid port                                                                  |
| `DATABASE_URL`                                                                                              | Yes                | API, Drizzle Kit                  | PostgreSQL connection string; secret-managed in production                                                 |
| `SESSION_SECRET`                                                                                            | Yes                | API                               | Long random value; production startup refuses weak/missing secrets (smoke-proven) — always set it          |
| `LOG_LEVEL`                                                                                                 | No                 | API                               | Pino level, default `info`                                                                                 |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`                                             | For OTP email      | API mailer                        | Port 465 = implicit TLS, 587 = STARTTLS; verify SPF/DKIM/DMARC                                             |
| `BASE_PATH`                                                                                                 | No                 | Vite build                        | Sub-path hosting only; default `/`                                                                         |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`                                                         | Compose            | PostgreSQL container              | Compose builds `DATABASE_URL` from these; password has no default                                          |
| `WEB_PORT`, `API_PORT`                                                                                      | No                 | Compose host ports                | Defaults 5000 (web) and 8080 (API, localhost only)                                                         |
| `CORS_ORIGINS`                                                                                              | Yes (cross-origin) | API                               | Exact-origin credentialed CORS allowlist; same-origin deployments may leave it empty                       |
| `APP_URL`                                                                                                   | Planned            | API/web                           | Canonical public URL; not read by current code — canonical/OG origin is injected at deploy time (FE-P2-11) |
| `REAL_MONEY_ENABLED`                                                                                        | Yes                | API                               | Defaults `false`; real-money gate returns 403 while off; see §10                                           |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_USERNAME`, `SEED_TEST_PLAYERS`, `SEED_TEST_PASSWORD` | Test/staging only  | `pnpm db:seed`                    | Test accounts come from env at seed time; never hardcoded, never in production                             |
| `API_PROXY_TARGET`                                                                                          | Local dev only     | Vite dev/preview proxy            | Root dev scripts set `http://127.0.0.1:8080`; Vite default is `http://127.0.0.1:18080`                     |
| `UPLOAD_DIR` / object-storage settings                                                                      | Planned            | API uploads                       | Local volume today; S3-compatible storage for scale                                                        |

## 3. Local and Docker runs

```bash
cp .env.example .env   # set POSTGRES_PASSWORD and SESSION_SECRET at minimum
docker compose up --build
# web: http://localhost:5000   api health: http://localhost:8080/api/healthz
```

- PostgreSQL data persists in the `postgres-data` volume; uploads in `api-uploads`. `docker compose down` keeps data; `down -v` destroys it — never run that against anything you care about.
- For host-based development with only the database in Docker: `docker compose -f docker-compose.yml -f docker-compose.dev.yml up db`, then run API/web with pnpm (README).
- Isolated test database: use a separate database name/volume (e.g. `frearena_test`) and a separate `DATABASE_URL`; tests must never point at development or production data.

## 4. Migrations and seeding

1. Schema changes ship as versioned Drizzle migrations reviewed in the pull request — never `drizzle-kit push` against production.
2. Deploy order: back up → run migration job → deploy API → deploy web → smoke test. Migrations are backward-compatible for one release (expand, then contract) so rollback stays possible.
3. Seeding is explicit and environment-scoped: test/staging seeds create accounts from `SEED_*` env vars; production gets no seeded admin and no demo data.
4. Root scripts `pnpm db:migrate` / `pnpm db:seed` delegate to the `@workspace/db` migration/seed scripts (and fail honestly if those ever go missing — they never fake success).

## 5. Backup and restore

- Automated daily PostgreSQL backups (plus WAL/PITR on managed DB), encrypted, stored off-host, retained at least 30 days; uploads bucket versioning enabled.
- Restore drill at least monthly into an isolated database: restore, run migrations check, verify row counts and ledger reconciliation, record the drill in TEST_RESULTS.md.
- Before every production migration or money-flow change: fresh backup + verified restore point.
- Player-data export/deletion procedure documented for privacy requests; financial records retained per legal advice.

## 6. Rollback

1. Keep the previous web/API images tagged and deployable; roll back by redeploying the previous tag.
2. Database: prefer forward-fix migrations; destructive down-migrations only with a verified backup and owner approval.
3. Feature flags (especially real-money) are the first rollback lever — disable the feature before rolling code.
4. After rollback: smoke test auth, tournament list, registration (free), room reveal timing, admin login; announce status to players if they were affected.

## 7. Monitoring and logging

- Liveness `GET /api/healthz` and readiness `GET /api/readyz` (database check) exist and are smoke-proven. Still to wire: alerting on readiness failure, 5xx rate, OTP email failures, scheduler lag, payout/dispute ageing, and disk/volume usage.
- Structured Pino logs shipped off-host with retention; no passwords, OTPs, session IDs, full UPI IDs, or room passwords in logs.
- Admin audit logs exist and are smoke-proven; least-privilege roles/MFA and finance dual control remain Partial (BE-021), separate from request logs.
- Error tracking for API and web with release tagging; uptime checks on web, API health, and a synthetic login.

## 8. HTTPS and domain

- TLS everywhere (managed certs or Let's Encrypt), HTTP→HTTPS redirect, HSTS after HTTPS is proven.
- One canonical domain/origin for web + `/api`; cookies `Secure; HttpOnly; SameSite=Lax` (same-origin) — no `SameSite=None` unless a cross-site embed is deliberately approved with CSRF controls.
- Security headers are set by the API and smoke-verified (BE-019 Fixed); keep CSP, `X-Content-Type-Options: nosniff`, frame protection, and referrer policy at the proxy/nginx too. Source maps are not publicly served. Canonical/og:url must be injected with the production origin at deploy time (FE-P2-11).

## 9. Scaling

- API instances are stateless once the scheduler moves to a single worker/leader lock; sessions already live in PostgreSQL.
- Uploads move from local disk to object storage + CDN before a second API instance; payment proofs stay private with signed, expiring URLs.
- Database: connection pooling sized per instance, indexes per ARCHITECTURE.md §5, read replica only when measured load requires it.
- Rate limits on auth/OTP/wallet/admin endpoints at API and proxy; queue email/WhatsApp sends with retry and dead-letter visibility.

## 10. Payment compliance blocker

**Blocker:** real-money deposits, entry fees, prizes, and withdrawals must remain disabled until FEATURE_DECISIONS.md §7 is fully satisfied — transactional ledger and idempotency (BE-005, BE-006, BE-014), a recorded manual-vs-provider decision with KYC/refund/payout proof, legal review for geography/age/tax/licensing, published policies, and finance audit/dual control. Deploying the code is not approval to enable money movement; `REAL_MONEY_ENABLED` defaults off and flipping it is an owner decision recorded in CHANGELOG.md.

## 11. Acceptance checklist template

Copy per release; every row needs evidence (link/output), not a tick from memory. Current branch state (17 Dec 2026): staging-only — rows 1, 3 (staging DB), 4, 5 (browser part), 8, 9, 10 are not yet evidenced for production; row 6 is evidenced (gate 403, `REAL_MONEY_ENABLED=false`); row 2 is not satisfied for production (P1 Partial/Blocked remain). See TEST_RESULTS.md §4.

| #   | Check                                                                              | Evidence               | Result |
| --- | ---------------------------------------------------------------------------------- | ---------------------- | ------ |
| 1   | CI green: frozen install, typecheck, format, tests, build, dependency audit        | CI run URL             | ☐      |
| 2   | P0/P1 tracker items for this release Fixed with retest evidence                    | BUG_TRACKER.md IDs     | ☐      |
| 3   | Migrations applied on staging from production-like snapshot                        | Migration log          | ☐      |
| 4   | Backup taken and restore verified                                                  | Drill record           | ☐      |
| 5   | Smoke: register/OTP, login, free registration, room reveal, results, admin actions | Tester + screenshots   | ☐      |
| 6   | Money paths disabled or fully gated per §10                                        | Flag/config screenshot | ☐      |
| 7   | HTTPS, headers, cookie flags verified                                              | Header dump            | ☐      |
| 8   | Monitoring/alerts firing in test                                                   | Alert record           | ☐      |
| 9   | Rollback rehearsed or previous image confirmed deployable                          | Image tags             | ☐      |
| 10  | Policies/support ownership current                                                 | URLs + named owner     | ☐      |

## 12. Render free staging (approved 17 Dec 2026)

`render.yaml` declares exactly one free web service (`frearena-staging`, Singapore) and one free PostgreSQL database (`frearena-staging-db`, Singapore). The API serves the built SPA from `WEB_DIST_DIR` on the same origin, so no separate static service or CORS origin is needed. Build: frozen pnpm install + `pnpm run build:render`. Start: `pnpm run start:render`, which runs migrations, the env admin seed, the gated staging demo seed (`SEED_DEMO_DATA=true`, refused if real money is enabled), then the API. Health check: `/api/healthz`.

Secrets are never committed: Render generates `SESSION_SECRET`, `SEED_ADMIN_PASSWORD`, and `SEED_DEMO_PLAYER_PASSWORD` (`generateValue: true`); `DATABASE_URL` comes `fromDatabase`. Staging usernames are `admin@frearena.preview` and `player1@test.local`; passwords are read from the Render service Environment tab by the owner and must not be copied into git or docs. `REAL_MONEY_ENABLED=false`, `TRUST_PROXY=true`, `COOKIE_SECURE=true`.

Free-tier limits to tell every tester: the web service spins down after about 15 idle minutes and takes about a minute to wake; the free PostgreSQL database is 1 GB and **expires 30 days after creation** (14-day grace period to upgrade). Uploads on the free filesystem are ephemeral. This is a demo/staging link only — synthetic data, no real payments, no production users.

Source-transfer note: Render deploys from a connected Git repository (or public Git URL / prebuilt image). The implementation branch must exist on GitHub before the Blueprint can be created from it; until the GitHub Contents-write blocker clears, use the prepared deployment bundle and push the branch from an owner-authenticated session, then create the Blueprint in Render (New → Blueprint → select `Free-Fire-Hub1`, branch `frearena/production-readiness`) and confirm both resources show the **Free** plan before applying. Stop/delete: Render Dashboard → service/database → Settings → Delete; deleting the database destroys staging data.

## 13. Vercel Hobby free staging (chosen 17 Dec 2026)

Architecture: Vite static output (`artifacts/freefire-tournament/dist/public`) is served by Vercel CDN; `vercel.json` rewrites `/api/*` to one Node Function (`api/index.mjs`) and non-API routes to `/index.html`. The function imports the esbuild API bundle (`artifacts/api-server/dist/vercel.mjs`), exports Express only, and does not run the scheduler, migrations or seeds per request. `DB_POOL_MAX=1`; sessions share the app pool.

Database: add Neon Postgres from the Vercel Marketplace on the free plan. The app uses pooled `DATABASE_URL`; one-time setup uses direct `DATABASE_URL_UNPOOLED` when present because migrations/seed advisory locks need session state:

```bash
pnpm install --frozen-lockfile
pnpm run build:vercel
# With Neon env + generated staging secrets exported locally (never committed):
pnpm run setup:vercel-db
```

Required Production env: `DATABASE_URL` (Neon pooled), `DATABASE_URL_UNPOOLED` (Neon direct, setup only), `DATABASE_SSL=true`, `DB_POOL_MAX=1`, `SESSION_SECRET` (generated, 32+ chars), `NODE_ENV=production`, `REAL_MONEY_ENABLED=false`, `SEED_DEMO_DATA=true`, `SEED_ADMIN_EMAIL=admin@frearena.preview`, `SEED_ADMIN_USERNAME=admin`, `SEED_ADMIN_PASSWORD` (generated), `SEED_DEMO_PLAYER_EMAIL=player1@test.local`, `SEED_DEMO_PLAYER_USERNAME=demoplayer`, `SEED_DEMO_PLAYER_PASSWORD` (generated), `SEED_TEST_PLAYERS=0`, `TRUST_PROXY=true`, `COOKIE_SECURE=true`, `SCHEDULER_ENABLED=false`, `UPLOADS_DIR=/tmp/frearena/uploads`, `PRIVATE_UPLOADS_DIR=/tmp/frearena/private-uploads`.

Limits/blockers: Hobby is staging only; function cold starts/timeouts and usage caps apply. Uploads in `/tmp` are ephemeral and not shared across instances; private proofs must move to object storage before production. The tournament scheduler does not run on Vercel, so time-based auto-completion needs an external cron/worker later. Neon free-plan storage/compute/branch limits apply; avoid per-preview database branching exhaustion. Stop/delete: Vercel Project Settings → Delete Project, and delete the Neon resource separately if no longer needed.

## Vercel staging deployed (17 Dec 2026)

Live URL: https://frearena-staging.vercel.app. Project `frearena-staging` on Vercel Hobby, team `zeeshan-96a2`, Production Branch `frearena/vercel-staging` (`57314c2`), Neon Free database `frearena-staging-db`. Generated seed passwords are readable by the owner in Vercel Project Settings > Environment Variables; session secret is stored as a Secret. Delete project and Neon resource separately to stop staging.

## Phase 2 update — 18 December 2026

Midnight Arena premium redesign implemented locally on `frearena/phase-2-premium-redesign`. Saved teams, daily cron reconciliation endpoint, OpenAPI route inventory (91 operations, 0 missing), CSP single-origin fix, N+1 batching, indexes, notifications crash fix, and sandbox-wallet gating are included. QA: typecheck pass, unit tests 9/9 frontend and 11/11 backend, 132 API/browser checks pass, 90 responsive checks pass, axe sampled routes 0 violations, warm local load p95 82 ms. Live Vercel update and `CRON_SECRET` env remain parent deployment steps. Real money remains disabled; production readiness is not claimed. Full evidence: `~/workspace/frearena-production/phase2/PHASE2_REPORT.md`.
