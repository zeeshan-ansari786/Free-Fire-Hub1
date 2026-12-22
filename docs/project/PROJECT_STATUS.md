# FREARENA Project Status

## Index

| No. | Title             | Description                                   | Page/Section |
| --- | ----------------- | --------------------------------------------- | ------------ |
| 1   | Verdict           | Production-readiness verdict and date         | §1           |
| 2   | What exists today | Working/partial/broken/missing summary        | §2           |
| 3   | Finding counts    | 75 audit findings by severity and status      | §3           |
| 4   | Workstreams       | Backend, frontend, devops/docs, product/legal | §4           |
| 5   | Phase gates       | Exit criteria per phase                       | §5           |
| 6   | Next actions      | Immediate ordered actions                     | §6           |

Last updated: **17 December 2026** (post-implementation evidence pass) · Branch: `frearena/production-readiness` · Base commit: `f13e648`

## 1. Verdict

**READY FOR STAGING ONLY — free/synthetic tournaments with `REAL_MONEY_ENABLED=false`. NOT READY FOR PRODUCTION, and NOT READY FOR REAL MONEY.**

Why staging-only, honestly: all 9 P0 findings are Fixed with retest evidence (109-check live API smoke against isolated PostgreSQL, frontend tests 8/8, backend unit tests 11/11, root typecheck and recursive builds pass — see TEST_RESULTS.md). That clears the release-blocking security/privacy/money-integrity defects for a controlled staging environment with synthetic data. It does **not** clear production: 20 of 28 P1 findings are still Partial and 1 is Blocked (BE-014 payment compliance), browser responsive/accessibility QA timed out with no screenshots, the dependency audit is blocked (registry `ECONNRESET` twice), Docker builds could not run locally and no CI run is evidenced yet, and legal/KYC/provider compliance for real money is unresolved. Real-money deposits, entry fees, prizes, and withdrawals stay gated off (`REAL_MONEY_ENABLED=false`, gate returns 403 in smoke).

## 2. What exists today

| Area                                                               | State after implementation               | Notes                                                                                                                   |
| ------------------------------------------------------------------ | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Public discovery, tournament detail, leaderboard, profile, support | Working in staging scope                 | Search/filter/sort/pagination logic unit-tested; browser QA not completed (FE-P1-10/11)                                 |
| Auth (register, OTP verify, login, logout, password reset)         | Working                                  | OTP lockout, password reset, session revoke, ban/unban proven in smoke                                                  |
| Tournament registration (solo/duo/squad)                           | Working for free/synthetic               | Idempotency, check-in, waitlist promotion, duplicate-UID rejection, concurrency races proven                            |
| Wallet (sandbox deposit/withdrawal/approval/refund)                | Sandbox only                             | Real money gated 403; legal/KYC/provider compliance unresolved (BE-014 Blocked)                                         |
| Room ID/password release                                           | Working                                  | Secrecy + release window proven in smoke and frontend unit test                                                         |
| Results and leaderboards                                           | Working                                  | Correction-safe settlement, no double credit, PII-free leaderboard/profile proven                                       |
| Admin console                                                      | Working, depth gaps remain               | Audit logs proven; dispute-queue/investigation depth and browser admin QA remain (FE-P2-09)                             |
| Notifications/reports/support/LFT/organizer trust                  | Working, depth gaps remain               | All exercised in smoke; organizer/team depth (saved teams, invites, brackets) still missing                             |
| Tests, CI, migrations, Docker, backups                             | Tests + migrations proven; rest unproven | Migrations 0000+0001 applied in smoke; Docker unavailable locally, CI run and backup drill not yet evidenced            |
| Uploads                                                            | Safer, not scale-proven                  | Magic-byte check + private proof access proven; object storage/autoscale survival not proven                            |
| Performance                                                        | Improved                                 | Main chunk 388.07 kB / 124.51 kB gzip (was 797.58 / 231.78), admin lazy 90.22 kB, API bundle 3.0 MB; Lighthouse not run |

## 3. Finding counts

| Severity    | Fixed (Retest Pass) | Partial |  Open | Blocked |  Total |
| ----------- | ------------------: | ------: | ----: | ------: | -----: |
| P0 Critical |                   9 |       0 |     0 |       0 |      9 |
| P1 High     |                   6 |      20 |     1 |       1 |     28 |
| P2 Medium   |                   1 |      23 |     2 |       1 |     27 |
| P3 Low      |                   2 |       5 |     4 |       0 |     11 |
| **Total**   |              **18** |  **48** | **7** |   **2** | **75** |

Full register with per-finding evidence/gap: BUG_TRACKER.md. `Partial` means implemented but runtime/browser/CI/compliance proof is missing — not closed. Blocked: BE-014 (payment compliance) and BE-030 (dependency audit registry failure).

## 4. Workstreams

| Workstream                      | Owns                                                                                        | Key documents                               |
| ------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Backend/DB/security             | `artifacts/api-server`, `lib/db`, `lib/api-spec`, `lib/api-zod`                             | BUG_TRACKER BE-\*, ARCHITECTURE.md          |
| Frontend/product                | `artifacts/freefire-tournament`, `lib/api-client-react`                                     | BUG_TRACKER FE-\*, FEATURE_DECISIONS.md     |
| DevOps/docs/quality gate        | `docs/project/**`, README, `.env.example`, `.gitignore`, Docker, `.github/**`, root scripts | DEPLOYMENT.md, TEST_RESULTS.md              |
| Product/legal (owner decisions) | Real-money model, policies, organizer scope, launch scope                                   | FEATURE_DECISIONS.md, REMAINING_BLOCKERS.md |

## 5. Phase gates

| Phase                    | Scope                                                                       | Exit gate                                                                                               | State 17 Dec 2026                                                                                                |
| ------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 0 Containment            | BE-001..004, destructive part of BE-007, FE-P0-01                           | No default credential, room/PII leak, reflective CORS, or hardcoded payment fallback; regression-tested | **Passed** — all Fixed/Retest Pass in smoke                                                                      |
| 1 Data integrity         | BE-005..008, BE-016                                                         | Concurrency, failure-injection, and reconciliation tests pass on an isolated DB                         | **Passed for staging** — races/idempotency/corrections proven; real-money reconciliation still blocked by BE-014 |
| 2 Auth/API safety        | BE-009..011, BE-015, BE-018, BE-019, BE-021, BE-025; FE-P1-01..06, FE-P1-12 | Contract, role-matrix, room-reveal, and API-failure tests pass                                          | Partial — core proven, OpenAPI completeness and browser journeys remain                                          |
| 3 Tournament correctness | BE-012, BE-013, BE-020, BE-027, BE-035; FE-P1-07..09                        | State machines, team/check-in/waitlist scope implemented or formally deferred                           | Partial — check-in/waitlist done; team/organizer/bracket depth remains                                           |
| 4 Payments/operations    | BE-014, BE-017, BE-022..024, BE-028..030, BE-033; FE-P2-15                  | Legal/provider decision recorded; backup/restore/rollback drills pass; CI gates green                   | **Not passed** — compliance unresolved, audit blocked, Docker/CI/drills unproven                                 |
| 5 Completeness/polish    | Remaining P2/P3                                                             | Closed or formally accepted with owner and date; acceptance checklist fully evidenced                   | Not passed — most P2/P3 Partial/Open                                                                             |

## 6. Next actions

1. Deploy to staging only (free/synthetic, `REAL_MONEY_ENABLED=false`); keep real money gated until BE-014 clears.
2. Get a green CI run (typecheck, tests, build, dependency audit retry, Docker image builds) and record it in TEST_RESULTS.md — this is the missing proof for BE-017/BE-023/BE-030.
3. Complete browser QA: responsive viewports, accessibility (axe), and core journeys with screenshots (FE-P1-10/11 and the Partial FE items); run Lighthouse.
4. Owner decisions: payment model + legal/KYC review, credential-rotation confirmation, canonical production origin for SEO/OG, organizer/team scope (REMAINING_BLOCKERS.md §3).
5. Backup/restore and rollback drills on staging before any production discussion.

GitHub delivery status (17 Dec 2026): remote branch `frearena/production-readiness` exists at base `f13e648`; the approved 249-file snapshot push was denied (`403 Resource not accessible by integration`), so implementation commits remain local and no pull request exists yet. Grant the Muse GitHub App Contents read/write on `Free-Fire-Hub1`, then push the local branch and open the PR.

Local QA continuation complete (17 Dec 2026 evening): responsive matrix 70/70 with zero overflow, axe defects fixed in code (retest pending), Lighthouse blocked (no Chrome), OSV dependency scan done with major upgrades applied (zod 3.x and CI audit confirmation remain), backup/restore drill passed, local load check 300/300 with high p95, API smoke now 115 checks. Verdict unchanged: staging only, real money disabled.

GitHub delivery retry (17 Dec 2026, after owner confirmed repository selection/Contents read-write): snapshot push of 252 changed UTF-8 files still failed with `403 Resource not accessible by integration` while creating the Git tree. Remote branch remains at `f13e648`, no pull request exists, local branch is clean at `6ca28d3` plus this note. Do not retry until the GitHub App installation actually grants Contents write on Free-Fire-Hub1 (check installation permissions, not only repository selection).

Render staging preparation (17 Dec 2026): Zeeshan chose free Render staging. Single-origin SPA serving from the API, `render.yaml` Blueprint (one free web service + one free PostgreSQL, Singapore), gated idempotent staging demo seed, and `build:render`/`start:render` scripts added and verified locally (typecheck, Render build, unit tests 8/8 + 11/11, start-command run: migrations, admin/player login, 3 demo tournaments, SPA fallback, API 404 JSON, real-money gate 403, seed re-run without duplicates). Public Render link still requires the branch on GitHub (Contents-write 403 blocker) and owner Render sign-in; free web service sleeps after ~15 idle minutes and free Postgres expires after 30 days.

Vercel Hobby staging preparation (17 Dec 2026): Zeeshan switched from Render/Replit to Vercel because it is free. Added `vercel.json`, `api/index.mjs` serverless Express entry, `build:vercel`, `setup:vercel-db`, Neon pooled/unpooled handling, `DB_POOL_MAX=1`, shared session pool, and `/tmp` ephemeral uploads. Local verification passed: typecheck, `build:vercel`, unit tests 8/8 + 11/11, isolated DB setup (migrations, admin/demo player, 3 tournaments), handler health/ready/tournaments/SPA fallback/API 404/login, and real-money deposit gate 403. Not deployed yet: Vercel account connection, Neon free database, env secrets, DB setup and production deployment remain. Scheduler and durable uploads are not available in this staging shape.

## Vercel staging live (17 Dec 2026)

- Public staging: https://frearena-staging.vercel.app
- Vercel Hobby project `frearena-staging`, team `zeeshan-96a2`; Neon Free PostgreSQL `frearena-staging-db` (0.5 GB, Washington), Production only.
- GitHub bootstrap branch `frearena/vercel-staging` at `57314c2`; `main` untouched. Source commit `e107372`.
- Verified publicly: home/tournaments, 3 free demo tournaments, `/api/healthz` ok, `/api/readyz` database ok and `realMoneyEnabled:false`, admin/demo login.
- Staging only: synthetic data, scheduler off, ephemeral `/tmp` uploads, Hobby/Neon free limits.

## Phase 2 update — 18 December 2026

Midnight Arena premium redesign implemented locally on `frearena/phase-2-premium-redesign`. Saved teams, daily cron reconciliation endpoint, OpenAPI route inventory (91 operations, 0 missing), CSP single-origin fix, N+1 batching, indexes, notifications crash fix, and sandbox-wallet gating are included. QA: typecheck pass, unit tests 9/9 frontend and 11/11 backend, 132 API/browser checks pass, 90 responsive checks pass, axe sampled routes 0 violations, warm local load p95 82 ms. Live Vercel update and `CRON_SECRET` env remain parent deployment steps. Real money remains disabled; production readiness is not claimed. Full evidence: `~/workspace/frearena-production/phase2/PHASE2_REPORT.md`.
