# FREARENA Architecture

## Index

| No. | Title               | Description                                   | Page/Section |
| --- | ------------------- | --------------------------------------------- | ------------ |
| 1   | System overview     | Components and request flow                   | §1           |
| 2   | Workspace layout    | Packages and ownership                        | §2           |
| 3   | Frontend            | React/Vite app structure                      | §3           |
| 4   | API server          | Express app, routes, jobs                     | §4           |
| 5   | Database            | PostgreSQL/Drizzle schema and integrity rules | §5           |
| 6   | Auth and sessions   | OTP, cookies, roles                           | §6           |
| 7   | Integrations        | Email, WhatsApp, uploads, payments            | §7           |
| 8   | Target architecture | Changes required for production scale         | §8           |
| 9   | Key decisions       | Recorded architectural choices                | §9           |

## 1. System overview

```mermaid
flowchart LR
  Browser["Player / Admin browser"] -->|HTTPS| Web["Web (React + Vite build, served static)"]
  Web -->|"/api/* same-origin"| API["API server (Express 5, TypeScript)"]
  API --> DB[("PostgreSQL (Drizzle ORM)")]
  API --> Sess[("Session store (PostgreSQL)")]
  API --> SMTP["SMTP (OTP email)"]
  API --> WA["WhatsApp alert service (optional)"]
  API --> Files["Uploads (QR/banner/proof images)"]
```

- The browser only talks to one origin. In Docker, nginx serves the web build and proxies `/api/*` to the API container; in production a reverse proxy/CDN does the same. This keeps session cookies same-site and removes the need for permissive CORS.
- The API is the only writer to PostgreSQL. Money, registration, and results changes are transactional and idempotent (see §5); the audit's check-then-act sequences were replaced and proven under concurrent registration/withdrawal races in the 109-check smoke run (TEST_RESULTS.md).

## 2. Workspace layout

pnpm workspace (Node 24, `packageManager: pnpm@10.34.10`, TypeScript). Root scripts are documented in README.md.

| Path                            | Package                          | Role                                                                        |
| ------------------------------- | -------------------------------- | --------------------------------------------------------------------------- |
| `artifacts/freefire-tournament` | `@workspace/freefire-tournament` | Player/admin web app (React, Vite, Wouter, TanStack Query, Tailwind, Radix) |
| `artifacts/api-server`          | `@workspace/api-server`          | Express API, esbuild bundle to `dist/index.mjs`                             |
| `artifacts/mockup-sandbox`      | `@workspace/mockup-sandbox`      | UI mockup sandbox; not part of production                                   |
| `lib/db`                        | `@workspace/db`                  | Drizzle schema, pool, Drizzle Kit config                                    |
| `lib/api-spec`                  | `@workspace/api-spec`            | OpenAPI 3.1 spec + Orval codegen config                                     |
| `lib/api-zod`                   | `@workspace/api-zod`             | Generated Zod schemas shared by API validation                              |
| `lib/api-client-react`          | `@workspace/api-client-react`    | Generated React Query client + `customFetch`                                |
| `scripts`                       | `@workspace/scripts`             | Workspace helper scripts                                                    |
| `docs/project`                  | —                                | Project status, tracker, decisions, deployment, test evidence               |

## 3. Frontend

- Routes: `/`, `/login`, `/register`, `/verify-otp`, `/forgot-password`, `/reset-password`, `/tournaments`, `/tournaments/:id`, `/leaderboard`, `/profile`, `/profile/:userId`, `/account-settings`, `/my-matches`, `/wallet`, `/notifications`, `/support`, `/looking-for-team`, `/admin`, plus a 404 page. Admin is a lazy chunk (90.22 kB); main chunk is 388.07 kB / 124.51 kB gzip.
- Server state via TanStack React Query; API calls use the generated client where the contract exists and `customFetch` elsewhere — the OpenAPI contract now covers 62 paths, but completeness/drift closure is still Partial (FE-P1-02/BE-025).
- API base is relative (`/api/...`) by design: local development needs the Vite proxy or the Docker nginx proxy (README §Local development); there is no build-time API URL baked into the bundle.
- Implemented since the audit: shared error/empty/loading states, route guards, cache invalidation, accessibility/responsive work, OG/Twitter metadata, route-level code splitting. Still unproven: browser responsive/accessibility QA (Playwright Firefox timed out, no screenshots; axe/Lighthouse not run) and canonical/og:url production origin injection at deploy time.

## 4. API server

- Express 5, ESM, bundled with esbuild; Pino structured logging with credential redaction.
- Routers mounted under `/api`: health, auth, tournaments, registrations, leaderboard/results, players, wallet, admin, admin-config, notifications, reports, my-matches, support, looking-for-team.
- `GET /api/healthz` is liveness; `GET /api/readyz` is readiness (database check, 503 when unavailable). Both proven in smoke; pool/timeout/graceful-shutdown under load remain Partial (BE-029).
- A 30-second in-process scheduler transitions tournament states. It must become idempotent and single-runner (leader lock or separate worker) before running more than one API instance (BE-017).
- Startup does not delete users, auto-promote admins, or run destructive seed/migration work (BE-001/BE-007 Fixed, smoke-proven; production refuses weak/missing secrets). Migrations and seeding are explicit deploy steps, never import side effects. Admin seeding is env-only (`SEED_ADMIN_*`; legacy `ADMIN_SEED_*` accepted).

## 5. Database

PostgreSQL via Drizzle ORM (`pg` pool). Current tables: `users`, `email_otp`, `tournaments`, `registrations`, `leaderboard`, `transactions`, `notifications`, `reports`, `admin_config`, plus the `session` table for `connect-pg-simple`.

Production integrity rules (BE-005..008, BE-016 — implemented and smoke-proven for staging; real-money reconciliation remains blocked by BE-014):

- Versioned migrations in source control (`0000` baseline, `0001` hardening; both applied in smoke); `drizzle-kit push` is a local-dev convenience, never a production deploy step.
- Unique constraints: one active registration per user/team per tournament, one result per participant per tournament version, unique payment references and Free Fire UIDs where the product requires them.
- Check constraints: non-negative money/slots/kills/points, valid enum-like states, sane date ordering.
- Indexes for tournament status/start, registrations by tournament/user/status, transactions by user/type/status/date, leaderboard by tournament/rank, notifications/reports by date/status.
- Money as integer minor units with currency, moved only through an append-only ledger (reference, actor, related entity, balance-after, reversals). Denormalized counters (`filledSlots`, `walletBalance`, earnings, rank) are reconciled from source rows, never trusted blindly.
- Soft-delete/anonymization with retention rules instead of hard deletes that destroy financial history.

## 6. Auth and sessions

- Email + password (salted scrypt) with six-digit email OTP for registration verification; server-side sessions in PostgreSQL, HttpOnly cookie, 7-day max age. OTP lockout, password reset, session revoke, and ban/unban are smoke-proven.
- Hardening in place: mandatory `SESSION_SECRET` in production (refusal proven), CORS exact-origin allowlist (`CORS_ORIGINS`), CSRF protection incl. CSRF-token mode, OTP lockout, password reset, session revoke, admin audit logs. Remaining Partial: OTP pre-hijack paths (BE-009), least-privilege roles/MFA/config-secret depth (BE-021).

## 7. Integrations

| Integration      | Current state                                                                      | Production requirement                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| SMTP email (OTP) | Nodemailer, env-configured                                                         | Verified sending domain (SPF/DKIM/DMARC), retry/outbox, no OTP/PII in logs                                      |
| WhatsApp alerts  | Optional CallMeBot admin alerts, key stored in DB config                           | Secret-managed credentials, consent-based player messaging only, failure visibility (BE-022 Open — unevidenced) |
| Uploads          | Multer disk storage; magic-byte verification + private proof access (smoke-proven) | Object storage + CDN for scale/autoscale survival (BE-015 Partial)                                              |
| Payments         | Sandbox manual flows pass; real money gated off (`REAL_MONEY_ENABLED=false`, 403)  | Legal/KYC/provider decision + reconciliation before any real money (BE-014 Blocked)                             |

## 8. Target architecture

1. One public origin: CDN/reverse proxy → static web + `/api` → API instances (stateless; sessions already in PostgreSQL).
2. Separate processes: web/API, background worker (scheduler, notifications, reconciliation), one-shot migration job per deploy.
3. Managed PostgreSQL with automated backups + point-in-time recovery; object storage for uploads; secrets in the platform secret manager.
4. Observability: structured logs without excess PII, error tracking, uptime/readiness alerts, finance/admin audit trail, dashboards for registrations, payout ageing, and dispute ageing.
5. CI quality gates on every change: frozen install, typecheck, format check, unit/integration/E2E tests, build, dependency audit (`.github/workflows/ci.yml`). Locally proven: typecheck, frontend 8/8, backend unit 11/11, 109-check smoke, recursive builds, docs/config lint/format. Not yet evidenced: a green CI run, Docker image builds, dependency audit (registry `ECONNRESET` twice), full-codebase lint/format.

## 9. Key decisions

| Decision                                                               | Rationale                                                                                           |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Same-origin `/api` proxy instead of cross-origin API + permissive CORS | Same-site cookies, smaller CSRF/CORS attack surface, no build-time API URL                          |
| PostgreSQL for data and sessions                                       | One transactional store for money/registration/results; sessions survive API restarts and scale-out |
| Drizzle + versioned migrations                                         | Schema in TypeScript next to the code; reviewable, reversible deploy steps                          |
| Manual payments gated off, provider decision deferred                  | Player funds are not touched until ledger, compliance, and reconciliation exist                     |
| Free Fire room operations as the differentiator                        | Generic bracket tools cannot run custom rooms; see FEATURE_DECISIONS.md                             |

## Phase 2 update — 18 December 2026

Midnight Arena premium redesign implemented locally on `frearena/phase-2-premium-redesign`. Saved teams, daily cron reconciliation endpoint, OpenAPI route inventory (91 operations, 0 missing), CSP single-origin fix, N+1 batching, indexes, notifications crash fix, and sandbox-wallet gating are included. QA: typecheck pass, unit tests 9/9 frontend and 11/11 backend, 132 API/browser checks pass, 90 responsive checks pass, axe sampled routes 0 violations, warm local load p95 82 ms. Live Vercel update and `CRON_SECRET` env remain parent deployment steps. Real money remains disabled; production readiness is not claimed. Full evidence: `~/workspace/frearena-production/phase2/PHASE2_REPORT.md`.
