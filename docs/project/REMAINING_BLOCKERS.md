# FREARENA Remaining Blockers

## Index

| No. | Title                  | Description                               | Page/Section |
| --- | ---------------------- | ----------------------------------------- | ------------ |
| 1   | Launch blockers        | Must clear before any production launch   | §1           |
| 2   | Real-money blockers    | Additional gate for money features        | §2           |
| 3   | Owner decisions needed | Decisions only the project owner can make | §3           |
| 4   | Known limitations      | Accepted-for-now gaps with tracker links  | §4           |

Last updated: 17 December 2026 (post-implementation). Verdict: **ready for staging only** (free/synthetic, `REAL_MONEY_ENABLED=false`); not ready for production or real money. All 9 P0 findings are Fixed/Retest Pass; the blockers below are what remain. Items leave this file only when the linked tracker item is Fixed with evidence or the decision is recorded in FEATURE_DECISIONS.md.

## 1. Launch blockers (production)

| Blocker                                                                                                                                                                                                                                         | Tracker                                                                                                            | Why it blocks                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub contents write denied (`403 Resource not accessible by integration`) when pushing the 249-file snapshot; remote branch exists at base `f13e648`, local commits are preserved, no PR could be created                                     | GitHub App permissions                                                                                             | Implementation is not yet available on GitHub; owner must grant the Muse GitHub App Contents read/write for `Free-Fire-Hub1` (or push the local branch) before PR/CI proof |
| Payment compliance unresolved (legal/KYC/provider/reconciliation)                                                                                                                                                                               | BE-014 (Blocked)                                                                                                   | Real money cannot legally/operationally run; gate stays off                                                                                                                |
| No green CI run evidenced; Docker builds unproven locally                                                                                                                                                                                       | BE-017, BE-023                                                                                                     | Deploy artefacts and quality gates are not proven end-to-end                                                                                                               |
| Dependency audit blocked (registry `ECONNRESET` twice)                                                                                                                                                                                          | BE-030 (Blocked)                                                                                                   | Known-vulnerability state of dependencies is unknown                                                                                                                       |
| Browser responsive/accessibility QA not proven (Playwright Firefox timed out, no screenshots; axe/Lighthouse not run)                                                                                                                           | FE-P1-10, FE-P1-11, FE-P2-12                                                                                       | Core journeys may overflow or exclude users on real devices                                                                                                                |
| 20 P1 findings still Partial (OpenAPI completeness, organizer/team depth, admin audit/dispute queues, upload object storage, validation/error-contract coverage, cache invalidation, admin confirmations, wallet/registration browser journeys) | BE-009, BE-011, BE-013, BE-015, BE-018, BE-020, BE-021, BE-024, BE-025; FE-P1-01, FE-P1-02, FE-P1-05..09, FE-P1-12 | Production launch needs these closed or formally deferred by the owner                                                                                                     |
| Email/WhatsApp privacy/reliability unevidenced                                                                                                                                                                                                  | BE-022 (Open, P1)                                                                                                  | OTP/notification delivery and PII handling are unproven                                                                                                                    |
| Backup/restore and rollback drills not run                                                                                                                                                                                                      | DEPLOYMENT.md §5/§6, TEST_RESULTS.md §6                                                                            | Data recovery and bad-release recovery are unproven                                                                                                                        |
| Canonical production origin not set for canonical/OG URLs                                                                                                                                                                                       | FE-P2-11, FE-P3-07                                                                                                 | Sharing/indexation point nowhere authoritative until injected at deploy time                                                                                               |
| Full-codebase lint/format not proven (docs/config scope passes)                                                                                                                                                                                 | BE-023                                                                                                             | Quality gate does not yet cover all code                                                                                                                                   |

Cleared since the audit (no longer blockers): hardcoded admin credential/auto-promotion (BE-001), room-credential leaks (BE-002/FE-P1-04), PII/wallet exposure (BE-003), reflective CORS/no CSRF (BE-004), non-transactional registration/wallet/results (BE-005/BE-006/BE-008), destructive startup/delete (BE-007), hardcoded payment/support fallbacks (FE-P0-01), missing migrations/tests (BE-016, test suites now exist) — all Fixed/Retest Pass, evidence in TEST_RESULTS.md §4/§5. Owner must still confirm rotation of any credential that ever shipped in repo/docs.

## 2. Real-money blockers

`REAL_MONEY_ENABLED=false` and the gate returns 403 (smoke-proven). Sandbox deposit/withdraw/approval/refund and paid-registration no-double-charge pass, but that is not compliance. Everything in FEATURE_DECISIONS.md §7 still applies beyond the now-fixed code items: recorded manual-vs-provider payment decision with KYC/refund/payout proof, legal review (skill-vs-chance, age, geography, tax/TDS, licensing), published policies, finance audit/dual control, reconciliation against real payment rails, and payout-ageing monitoring. Until BE-014 clears, deposits/withdrawals/entry fees/prizes stay disabled even if the code deploys to staging.

## 3. Owner decisions needed

| Decision                           | Options                                                                                 | Needed before        |
| ---------------------------------- | --------------------------------------------------------------------------------------- | -------------------- |
| Launch scope                       | Staging free/synthetic now (current verdict) vs wait for production readiness           | Any public launch    |
| Payment model                      | Manual UPI with controls vs licensed provider vs no money                               | BE-014 / Phase 4     |
| Legal/KYC review                   | Engage review for geography, age, tax/TDS, licensing, KYC                               | Real-money gate      |
| Organizer model                    | Admin-run only vs self-serve organizers (D3 reliability score needs organizer identity) | BE-035 scope         |
| Team model depth                   | Saved squads + invites + substitutes vs per-tournament member lists                     | BE-013 build         |
| Hosting                            | Single VPS Compose vs managed containers + managed PostgreSQL                           | First staging deploy |
| Domain / canonical origin          | Production origin to inject into canonical/og:url at deploy time                        | Public launch        |
| Support channels, policy ownership | Named owner for support/disputes and policy text                                        | Public launch        |
| Credential rotation                | Confirm any credential that ever shipped in the repo/docs is rotated everywhere         | Production launch    |

## 4. Known limitations

- GitHub: remote `frearena/production-readiness` branch was created from `main`, but the approved snapshot push was denied with `403 Resource not accessible by integration`; no pull request exists yet. Local branch commits must be pushed after Contents write access is granted.
- Staging only: synthetic/free data, `REAL_MONEY_ENABLED=false`. Do not point staging at real payment destinations or production data.
- Format/lint check passes for docs/config scope; full-codebase lint/format is still outstanding (BE-023).
- Uploads are safer (magic-byte check, private proofs) but remain local-disk until object storage lands (BE-015); do not run multiple API instances before then.
- No error monitoring/product analytics yet (FE-P2-15); no load, backup-restore, or rollback drill evidence (TEST_RESULTS.md §6).
- Competitor facts are as researched 17 Dec 2026; Gamerji's real-money pivot and Tournafest's GG Nation rebrand should be re-checked before positioning is finalized.

### Added 17 December 2026 evening

- Dependency gate: `pnpm audit` cannot reach the registry audit endpoint from this VM (`ECONNRESET`); OSV scan + upgrades done, but zod 3.25.76 → 4.x major upgrade and a green CI audit run remain before production.
- Three payment QR images are tracked in git history under `artifacts/api-server/public/uploads/`; removing them from the branch does not purge history — owner must decide on history purge and QR rotation before any public launch.
- Accessibility fixes from the axe run need an axe retest; Lighthouse needs a Chrome environment; authenticated/admin responsive QA not yet done.
- Local load p95 (810 ms) needs investigation on staging-grade infrastructure before production.

- Render live link: Blueprint and local verification are ready, but Render needs the implementation branch in a connected Git repository and the owner Render sign-in. GitHub snapshot push remains 403, so the branch must be pushed from an owner-authenticated session (deployment bundle prepared) before Blueprint creation. Free-tier limits apply: web sleep after ~15 idle minutes, free Postgres expiry after 30 days, ephemeral uploads.

- Vercel live link: code/config and local handler verification are ready, but deployment still needs Zeeshan to connect Vercel, create project `frearena-staging`, add Neon free Postgres, set generated env secrets, run `pnpm setup:vercel-db` once with Neon URLs, deploy Production on Hobby, and verify the public URL. No paid plan/card/upgrade is approved. Scheduler does not run on Vercel; uploads are ephemeral `/tmp` until object storage lands.

## Vercel staging status (17 Dec 2026)

Public staging is live at https://frearena-staging.vercel.app on Vercel Hobby + Neon Free. Remaining production blockers are unchanged: scheduler/external cron, durable object storage, P1 completion, CI/Docker proof, dependency audit confirmation, GitHub implementation branch/PR, and real-money legal/payment compliance.

## Phase 2 update — 18 December 2026

Midnight Arena premium redesign implemented locally on `frearena/phase-2-premium-redesign`. Saved teams, daily cron reconciliation endpoint, OpenAPI route inventory (91 operations, 0 missing), CSP single-origin fix, N+1 batching, indexes, notifications crash fix, and sandbox-wallet gating are included. QA: typecheck pass, unit tests 9/9 frontend and 11/11 backend, 132 API/browser checks pass, 90 responsive checks pass, axe sampled routes 0 violations, warm local load p95 82 ms. Live Vercel update and `CRON_SECRET` env remain parent deployment steps. Real money remains disabled; production readiness is not claimed. Full evidence: `~/workspace/frearena-production/phase2/PHASE2_REPORT.md`.
