# FREARENA Feature Decisions

## Index

| No. | Title               | Description                               | Page/Section |
| --- | ------------------- | ----------------------------------------- | ------------ |
| 1   | Decision principles | How features are classified               | §1           |
| 2   | Essential           | Must work before any launch               | §2           |
| 3   | Competitive         | Table stakes versus rivals                | §3           |
| 4   | Differentiating     | Chosen differentiators and sequence       | §4           |
| 5   | Future              | Valuable but later                        | §5           |
| 6   | Unnecessary         | Explicitly not building                   | §6           |
| 7   | Real-money gate     | Why money features stay off until cleared | §7           |

Evidence base: COMPETITOR_RESEARCH.md (17 December 2026) and the backend/frontend audits of the same date. Implementation state updated 17 Dec 2026 post-implementation: staging-ready for free/synthetic only; see PROJECT_STATUS.md and BUG_TRACKER.md for per-finding evidence.

## 1. Decision principles

1. Trust before growth: a feature that can lose a player's money, room slot, or result is fixed before any feature that adds users.
2. Free Fire native beats generic brackets: rivals are strong at generic formats and weak at custom-room operations; that gap is the opening.
3. No fake signals: no invented stats, player counts, reviews, or un-funded prize claims anywhere in the product.
4. Small, finishable scope: each differentiator ships as one complete loop (data + UI + admin + dispute path), not as a screen.

## 2. Essential (before any public launch)

| Feature                                                                              | Why essential                              | Tracker                  |
| ------------------------------------------------------------------------------------ | ------------------------------------------ | ------------------------ |
| Safe auth: OTP controls, password reset, session hardening, banned/unverified states | Account takeover and lockout destroy trust | BE-009, BE-010, FE-P1-06 |
| Room credentials released only to checked-in registrants inside the window           | Leaked rooms ruin matches                  | BE-002, FE-P1-04         |
| Public DTOs without PII/wallet data; restricted CORS + CSRF                          | Privacy and account safety                 | BE-003, BE-004           |
| Transactional registration, capacity, refunds; idempotent money actions              | Oversell/double-spend are existential      | BE-005, BE-006           |
| Correct, reversible results settlement with points table and tie-breaks              | Wrong winners = disputes and churn         | BE-008, FE-P1-09         |
| Honest error/empty/loading states; no hardcoded payment/support fallbacks            | Users must never pay a wrong destination   | FE-P0-01, FE-P1-01       |
| Admin confirmations, least-privilege roles, audit log                                | One misclick must not move money           | BE-021, FE-P1-05         |
| Terms, privacy, refund/cancellation, fair-play policies; support/dispute path        | Legal and trust baseline                   | BE-020, FE-P2-07         |

## 3. Competitive (table stakes rivals already have)

| Feature                                                         | Rival benchmark                             | Tracker                    |
| --------------------------------------------------------------- | ------------------------------------------- | -------------------------- |
| Tournament search, filters, sort, pagination with URL state     | Battlefy/start.gg discovery                 | FE-P2-01, BE-036           |
| Check-in windows + waitlist promotion                           | Battlefy, start.gg, Game.tv                 | BE-013                     |
| Team creation, rosters, invites, substitutes                    | Challengermode, Tournafest saved teams      | BE-013                     |
| Organizer cloning/templates for weekly scrims                   | Challengermode, Battlefy                    | BE-035                     |
| Persistent player/team profile, history, rankings that paginate | FACEIT Elo, Gamerji profile                 | FE-P2-02, FE-P2-03, BE-027 |
| Notifications with read state, badge, deep links                | Game.tv push, Challengermode                | FE-P2-02                   |
| SEO/social metadata, share cards, accessible responsive UI      | start.gg, Challonge embeds                  | FE-P2-10..12, FE-P1-10/11  |
| Dispute workflow with evidence attached to the match            | Battlefy match pages, Matcherino Call Admin | BE-020                     |

## 4. Differentiating (chosen)

Five differentiators are chosen, sequenced as one trust-and-operations loop. The first three ship together; the fourth reuses their data; the fifth drives retention. State after implementation: D1 and D4 partially implemented (check-in, timed room release, waitlist promotion, LFT proven in smoke; saved teams/invites/conflict depth missing), D2 partially implemented (correction-safe settlement proven; dispute-window/evidence depth remains), D3 partially implemented (organizer trust signals in smoke; prize-funding/payout status cannot complete while real money is gated), D5 not started.

| #   | Differentiator                                                                                                                                                                                                                       | Player/organizer value                                               | Minimum complete loop                                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| D1  | **Free Fire room operations pack** — slot list (solo/duo/squad), check-in, timed room ID/password release to checked-in squads only, waitlist auto-promotion, no-show replacement, schedule-conflict warning                         | Rooms start on time with the right players; no slot stealing         | Registration states + check-in window + room-release policy enforced by API and UI + admin room posting + audit entries |
| D2  | **Transparent result and points verification** — structured result submission with screenshot evidence, placement + kill points, published tie-break rules, dispute window, versioned corrections                                    | Players can verify every point; corrections never double-count       | Result versions + evidence storage + points calculator + dispute states + public per-match breakdown                    |
| D3  | **Organizer reliability and prize trust** — prize pool status shown before start (funded/pending), payout status per winner (pending/paid/reference), organizer completion rate, payout speed, dispute rate on every tournament card | Answers "will I actually get my prize, and when?" before registering | Prize ledger entries + payout states + organizer metrics computed from real events only                                 |
| D4  | **Waitlist and check-in discipline with looking-for-team** — LFT board with role, skill band, availability; conflict detection across a player's registered scrims                                                                   | Fills squads, reduces no-shows and double-booking                    | LFT posts + invites + overlap check on registration/check-in                                                            |
| D5  | **Skill-bracketed daily scrims** — rating-banded rooms so beginners are not farmed by pros                                                                                                                                           | Retention for new players; Gamercraft/FACEIT prove the pattern       | Rating from verified results only + banded tournament templates                                                         |

Supporting, low-cost: WhatsApp/Telegram share cards and reminders via deep links (meet Indian squads where they coordinate; no chat clone), Hindi/regional UI strings and low-bandwidth mode after D1–D3.

## 5. Future (after differentiators prove out)

- Season circuits and cross-organizer team rankings (Toornament/Challengermode pattern).
- Organizer self-serve SaaS: branded organizer pages, subscriptions, API/embeds.
- Screenshot OCR-assisted result extraction with human confirmation (Tournafest signal; accuracy must be proven before automation decides prizes).
- Native mobile app, push notifications, Discord bot.
- Sponsored prize pools and creator/club programmes.

## 6. Unnecessary (explicitly not building)

- A general chat/social feed, NFT/crypto features, or virtual-currency games of chance.
- Kernel anti-cheat or hardware checks (FACEIT model) — disproportionate for mobile custom rooms; use UID verification, evidence, and organizer moderation instead.
- Multi-game expansion before Free Fire operations are excellent.
- Fake engagement: inflated player counts, seeded reviews, or un-funded prize banners.

## 7. Real-money gate

Real-money deposits, entry fees, prize payouts, and withdrawals stay **disabled** (feature-flagged off, deposits not shown) until all of the following are true:

1. BE-001..BE-008, BE-014, and FE-P0-01 are Fixed with retest evidence (no default credential, no room/PII leak, transactional idempotent money flows, append-only ledger, reconciliation). State: BE-001..BE-008 and FE-P0-01 are Fixed/Retest Pass; BE-014 is Blocked, so this item is **not** satisfied.
2. A written payment decision exists: manual UPI with controls, or a licensed payment provider with webhooks, KYC, refund, and payout proof — including who holds player funds and for how long.
3. Legal review is recorded for the operating geography: skill-vs-chance classification, age limits, geo restrictions, tax/TDS handling, and required licences/registrations. Competitor evidence shows this risk is real: Gamerji's listing now states it is not a real-money platform, and Community Gaming/Repeat.gg shut down in 2026 with balance-withdrawal trust as the lesson.
4. Policies are published (terms, privacy, refund/cancellation, fair play, prize payout timeline) and support/dispute ownership is named.
5. Backup/restore and rollback drills pass, and finance actions require confirmation plus audit logging (dual control for large payouts).

Rationale: at audit time money could be double-processed, paid to a hardcoded fallback destination, or lost through destructive deletes. Those code defects are now Fixed and sandbox flows pass, but compliance is not a code property: legal/KYC/provider/reconciliation remain unresolved (BE-014 Blocked), so `REAL_MONEY_ENABLED=false` stays. Launching free/community tournaments first (staging now) proves room operations and result transparency (D1–D3) without putting player funds at risk; money is enabled only when the platform can prove, per rupee, where it is.

## Phase 2 update — 18 December 2026

Midnight Arena premium redesign implemented locally on `frearena/phase-2-premium-redesign`. Saved teams, daily cron reconciliation endpoint, OpenAPI route inventory (91 operations, 0 missing), CSP single-origin fix, N+1 batching, indexes, notifications crash fix, and sandbox-wallet gating are included. QA: typecheck pass, unit tests 9/9 frontend and 11/11 backend, 132 API/browser checks pass, 90 responsive checks pass, axe sampled routes 0 violations, warm local load p95 82 ms. Live Vercel update and `CRON_SECRET` env remain parent deployment steps. Real money remains disabled; production readiness is not claimed. Full evidence: `~/workspace/frearena-production/phase2/PHASE2_REPORT.md`.
