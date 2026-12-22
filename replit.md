# FREARENA Workspace Notes

| No. | Title                 | Description                               | Page/Section |
| --- | --------------------- | ----------------------------------------- | ------------ |
| 1   | Current documentation | Canonical setup and product docs          | §1           |
| 2   | Stack                 | Verified technology stack                 | §2           |
| 3   | Safety rules          | Secrets, money gate and environment rules | §3           |

## 1. Current documentation

Use [README.md](README.md) for setup and [docs/project/PROJECT_STATUS.md](docs/project/PROJECT_STATUS.md) for current status, architecture, deployment, testing and blockers. Current verdict: ready for staging only (free/synthetic, `REAL_MONEY_ENABLED=false`); not production or real money. This file is only a short workspace pointer so stale platform notes do not override the maintained documentation. It contains no credentials.

## 2. Stack

- pnpm workspace monorepo (`packageManager: pnpm@10.34.10`), TypeScript, Node.js 20+.
- Frontend: React, Vite and Tailwind CSS in `artifacts/freefire-tournament`.
- API: Express in `artifacts/api-server`.
- Database: PostgreSQL with Drizzle ORM in `lib/db`.
- Contracts: OpenAPI in `lib/api-spec`, generated Zod types in `lib/api-zod`, generated React Query client in `lib/api-client-react`.

## 3. Safety rules

- There are no default or documented credentials. Admin and test accounts are seeded only from environment variables (`SEED_ADMIN_*`; legacy `ADMIN_SEED_*` accepted); see `.env.example`. Confirm rotation of any credential that ever shipped in repo/docs before production.
- Real-money deposits, withdrawals, paid entry fees and prize payouts are disabled unless `REAL_MONEY_ENABLED=true` is explicitly set after compliance approval.
- Never commit `.env` files, uploaded payment proofs, database dumps or production secrets.
- Apply version-controlled migrations with `pnpm db:migrate`; do not use schema push against production.
