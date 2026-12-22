# FREARENA Master Task List

## Index

| No. | Title                           | Description                         | Page/Section |
| --- | ------------------------------- | ----------------------------------- | ------------ |
| 1   | Rules                           | How tasks are checked off           | §1           |
| 2   | Phase 0 Containment             | Release blockers first              | §2           |
| 3   | Phase 1 Data integrity          | Transactions, ledger, constraints   | §3           |
| 4   | Phase 2 Auth and API safety     | Validation, contracts, hardening    | §4           |
| 5   | Phase 3 Tournament correctness  | Teams, check-in, disputes           | §5           |
| 6   | Phase 4 Payments and operations | Compliance, CI/CD, observability    | §6           |
| 7   | Phase 5 Completeness and polish | Remaining P2/P3 and differentiators | §7           |
| 8   | Launch checklist                | Final go/no-go evidence             | §8           |

Last updated: 17 December 2026 (post-implementation). Tracker state: 18 Fixed / 48 Partial / 7 Open / 2 Blocked of 75; all 9 P0 Fixed. Verdict: ready for staging only (free/synthetic).

## 1. Rules

- A box is checked only when the linked BUG_TRACKER item is `Fixed` with retest evidence in TEST_RESULTS.md. Implemented-but-unproven work stays unchecked and is annotated `(Partial: …)`; externally gated work is annotated `(Blocked: …)`.
- Owners: **BE** backend, **FE** frontend, **OPS** devops/docs, **OWNER** product/legal decision by the project owner.
- No real-money launch until BE-014 clears and the payment-compliance decision is recorded; `REAL_MONEY_ENABLED` stays `false` until then.

## 2. Phase 0 — Containment

- [x] BE-001 Remove hardcoded seeded admin credential + auto-promotion; env-seeded test admin only (BE) — owner still to confirm rotation of any exposed credential (OWNER)
- [x] BE-002 Stop room-credential leaks in list/registration responses; single room-access policy (BE/FE)
- [x] BE-003 Public DTO allowlists; stop PII/wallet exposure (BE)
- [x] BE-004 Restrict CORS to known origins; CSRF protection (BE)
- [x] BE-007 (destructive part) Remove startup deletion of unverified users (BE)
- [x] FE-P0-01 Remove hardcoded payment/support fallbacks; disable deposits without valid config (FE)
- [x] Feature-flag real-money deposits/withdrawals/entry fees OFF until Phase 4 decision (BE/FE/OWNER) — `REAL_MONEY_ENABLED=false`, gate 403 proven in smoke
- [ ] Back up any existing database and verify a restore before schema changes (OPS) — drill not yet run

## 3. Phase 1 — Data integrity

- [x] BE-016 Versioned migrations, constraints, indexes, isolated test DB (BE/OPS) — migrations 0000+0001 applied in smoke
- [x] BE-005 Transactional, idempotent registration + wallet debit; capacity under concurrency (BE)
- [x] BE-006 Withdrawal/financial approval cannot double-process (BE) — FE confirmations remain Partial (FE-P1-05)
- [x] BE-007 (rest) Soft-delete instead of history-destroying deletes (BE)
- [x] BE-008 Correction-safe results settlement; no double-count (BE) — browser admin editing remains Partial (FE-P1-09)
- [ ] Append-only wallet ledger with reconciliation against real payment rails (BE) — sandbox flows proven; real-rail reconciliation blocked by BE-014

## 4. Phase 2 — Auth and API safety

- [ ] BE-009 OTP abuse/pre-hijack controls (Partial: lockout proven, pre-hijack paths unevidenced); [x] BE-010 session lifecycle + password reset (BE/FE: FE-P1-06 Partial — browser session QA)
- [ ] BE-011 Strict runtime validation on all routes (Partial); BE-018 central error contract (Partial)
- [ ] BE-015 Safe uploads (Partial: magic-byte + private proofs proven, object storage missing); [x] BE-019 HTTP hardening (headers proven)
- [ ] BE-021 Least-privilege admin roles + audit log (Partial: audit logs proven, roles/MFA/config-secret depth remains)
- [ ] BE-025 Complete OpenAPI + generated client (Partial: 62 paths, completeness unproven; FE-P1-02 Partial)
- [ ] FE-P1-01 Shared query error/empty/loading states + error boundary (Partial: browser QA)
- [ ] FE-P1-03/FE-P1-06 Shared auth/admin route guards, return URLs, session states (FE-P1-03 Fixed; FE-P1-06 Partial)
- [x] FE-P1-04 Single room-reveal rule in UI matching API policy (FE)
- [ ] FE-P1-12 Central query keys and mutation invalidation map (Partial: browser verification)

## 5. Phase 3 — Tournament correctness

- [x] BE-012 Consistent tournament state/refund/kick rules (BE) — FE-P1-07 browser journey Partial
- [ ] BE-013 Real team/roster/invite model (Partial: check-in/waitlist/duplicate-UID/LFT done; saved teams/invites/substitutes missing)
- [ ] BE-020 Reports/disputes/support resolution with evidence (Partial: reports/support/notifications proven; dispute-queue depth remains; FE-P2-07 Partial)
- [ ] BE-027 Safe global ranking; remove destructive manual stat editing (Partial)
- [ ] BE-035 Organizer/match/bracket scope decision, then build or defer in writing (Partial: organizer trust/support/LFT in; bracket/organizer depth missing) (OWNER/BE/FE)
- [ ] FE-P1-08 Wallet validation, idempotency, transaction states/receipts (Partial: logic unit-tested + smoke; browser journey)
- [ ] FE-P1-10/FE-P1-11 Accessibility and small-screen fixes for core journeys (Partial, retest Blocked: Playwright Firefox timed out, axe not run) (FE)

## 6. Phase 4 — Payments and operations

- [ ] BE-014 + OWNER: manual vs payment-provider decision; legal/age/geo/tax review; reconciliation and payout proof (Blocked: compliance unresolved)
- [ ] BE-017 Safe deployment model (Partial, retest Blocked: Docker unavailable locally, no CI run evidenced) (OPS/BE)
- [ ] BE-022 Email/WhatsApp privacy and reliability (Open); BE-028 audit-grade logging without excess PII (Partial) (BE)
- [ ] BE-023/FE-P2-15 Automated test suites wired into CI quality gates (Partial: frontend 8/8 + backend unit 11/11 + 109-check smoke exist; CI run, full-codebase lint/format, monitoring/analytics missing) (BE/FE/OPS)
- [ ] BE-024 Pagination/indexes/N+1 fixes for list and admin endpoints (Partial: pagination in, load unmeasured) (BE/FE: FE-P2-01, FE-P2-02, FE-P2-09 Partial)
- [ ] BE-029 Readiness/health, pool/timeout, graceful shutdown (Partial: health/ready proven) (BE/OPS)
- [ ] BE-030 Dependency audit, update policy, secret/SAST scanning (Blocked: `pnpm audit` registry `ECONNRESET` twice) (OPS)
- [ ] BE-033 Repository hygiene: env/uploads/logs/test artifacts ignored, runtime files untracked (Partial) (OPS)

## 7. Phase 5 — Completeness and polish

- [ ] Remaining BE-026, BE-031, BE-032, BE-034..040 (Partial/Open except BE-039 docs and BE-040 config Fixed)
- [ ] Remaining FE-P2-03..06, FE-P2-08, FE-P2-10..14 (Partial/Open except FE-P2-14 formatting Fixed; FE-P2-11/FE-P3-07 await canonical production origin)
- [ ] Remaining FE-P3-01..07 (Partial/Open)
- [ ] Differentiators in FEATURE_DECISIONS.md §4, in sequence, after the trust basics above are closed (D1–D4 partially implemented; D5 not started)

## 8. Launch checklist

Use the acceptance checklist template in DEPLOYMENT.md §11. Staging (free/synthetic, money gated) may proceed now. Production launch requires: all P0/P1 Fixed or formally deferred by the owner, CI green (typecheck, format, tests, build, dependency audit, Docker builds), browser responsive/accessibility QA passed with screenshots, backup restore drill passed, rollback rehearsed, policies published (terms, privacy, refund/cancellation, fair play), canonical origin set, credential rotation confirmed, and support/dispute ownership named. Real money additionally requires BE-014 clearance (FEATURE_DECISIONS.md §7).

## Phase 2 update — 18 December 2026

Midnight Arena premium redesign implemented locally on `frearena/phase-2-premium-redesign`. Saved teams, daily cron reconciliation endpoint, OpenAPI route inventory (91 operations, 0 missing), CSP single-origin fix, N+1 batching, indexes, notifications crash fix, and sandbox-wallet gating are included. QA: typecheck pass, unit tests 9/9 frontend and 11/11 backend, 132 API/browser checks pass, 90 responsive checks pass, axe sampled routes 0 violations, warm local load p95 82 ms. Live Vercel update and `CRON_SECRET` env remain parent deployment steps. Real money remains disabled; production readiness is not claimed. Full evidence: `~/workspace/frearena-production/phase2/PHASE2_REPORT.md`.
