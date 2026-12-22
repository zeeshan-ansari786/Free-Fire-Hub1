# FREARENA — Free Fire Tournament Platform

Tournament platform for Free Fire custom-room competitions: discovery, registration, room operations, results/leaderboards, player profiles, notifications, and an admin console. Built as a pnpm-workspace monorepo.

## Index

| No. | Title                | Description                            | Page/Section |
| --- | -------------------- | -------------------------------------- | ------------ |
| 1   | Tech stack           | Real stack, no placeholders            | §1           |
| 2   | Quick start (Docker) | Web + API + PostgreSQL in one command  | §2           |
| 3   | Local development    | pnpm workflow, ports, API proxy        | §3           |
| 4   | Environment          | Variables and test accounts            | §4           |
| 5   | Scripts              | Root commands and honest-failure rules | §5           |
| 6   | Project structure    | Workspace layout                       | §6           |
| 7   | Deployment           | Pointers to the deployment guide       | §7           |
| 8   | Documentation        | Project docs map                       | §8           |

> **Status: ready for staging only** (free/synthetic tournaments, `REAL_MONEY_ENABLED=false`) — not ready for production or real money. A 17 Dec 2026 audit found 75 findings; after implementation all 9 P0 findings are Fixed with retest evidence (109-check API smoke, frontend tests 8/8, backend unit tests 11/11), while 48 findings remain Partial, 7 Open, and 2 Blocked (payment compliance, dependency audit). Real-money features must stay disabled until the gate in `docs/project/FEATURE_DECISIONS.md` §7 is cleared. See `docs/project/PROJECT_STATUS.md`, `docs/project/BUG_TRACKER.md`, and `docs/project/TEST_RESULTS.md`.

## 1. Tech stack

| Layer    | Technology                                                                                 |
| -------- | ------------------------------------------------------------------------------------------ |
| Web      | React 19, Vite 7, TypeScript, Wouter routing, TanStack React Query, Tailwind CSS, Radix UI |
| API      | Node 24, Express 5, TypeScript (esbuild bundle), Pino logging, express-session             |
| Database | PostgreSQL 16, Drizzle ORM + Drizzle Kit, `pg` driver, PostgreSQL session store            |
| Contract | OpenAPI 3.1 (`lib/api-spec`) → Orval-generated Zod schemas and React Query client          |
| Tooling  | pnpm workspace (`packageManager: pnpm@10.34.10`), Prettier, GitHub Actions CI, Docker      |

There is no MongoDB, Python service, or MERN stack in this repository; earlier README text claiming otherwise was incorrect and has been removed.

## 2. Quick start (Docker)

Prerequisites: Docker with Compose.

```bash
cp .env.example .env
# edit .env: set POSTGRES_PASSWORD and a long random SESSION_SECRET
docker compose up --build
```

- Web: <http://localhost:5000> (nginx serves the build and proxies `/api/*` to the API)
- API health: <http://localhost:8080/api/healthz> (bound to localhost only)
- Data persists in Docker volumes (`postgres-data`, `api-uploads`). `docker compose down` keeps data; `down -v` deletes it.

## 3. Local development

Prerequisites: Node 24, pnpm 10 (`corepack enable` or install pnpm), PostgreSQL 16 (or Docker for the database only).

```bash
pnpm install --frozen-lockfile
cp .env.example .env   # set DATABASE_URL, SESSION_SECRET, SMTP_* if testing OTP

# Option A: database in Docker, apps on host
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d db
pnpm dev               # API on :8080 and web on :5000

# Option B: separate terminals
pnpm dev:api           # API  -> http://localhost:8080/api/healthz
pnpm dev:web           # web  -> http://localhost:5000
```

Ports and the API proxy:

- The web app calls relative `/api/...` URLs. Something must proxy them to the API: Docker nginx does this; Replit's workspace proxy did this originally. For host development the Vite dev/preview server proxies `/api` to `API_PROXY_TARGET` (the root `dev`/`dev:web` scripts set it to `http://127.0.0.1:8080` to match `dev:api`; the Vite config default is `http://127.0.0.1:18080`).
- Use an **isolated database** for development/testing (its own database name and credentials). Never point `DATABASE_URL` at production or shared data, and never run seed/demo data against a real database.
- Schema: `pnpm db:migrate` applies the versioned migrations in `lib/db/migrations`. `pnpm --filter @workspace/db run push` (Drizzle Kit) is a local prototyping shortcut only; production uses migrations — see `docs/project/DEPLOYMENT.md` §4.

## 4. Environment

All variables are documented in `.env.example` and `docs/project/DEPLOYMENT.md` §2. Rules:

- Never commit `.env` or any secret value. `.env.example` contains placeholders only.
- `SESSION_SECRET` and `DATABASE_URL` are mandatory; generate a long random session secret per environment.
- Test accounts are created by `pnpm db:seed` from `SEED_ADMIN_*` / `SEED_TEST_*` environment variables (legacy `ADMIN_SEED_*` names still accepted by seed code) — there are no documented default credentials, and production gets no seeded admin.
- `REAL_MONEY_ENABLED` defaults to `false` and the real-money gate returns 403 while off; do not enable deposits/withdrawals/entry fees until the real-money gate is cleared (legal/KYC/provider compliance unresolved).

## 5. Scripts

| Command                             | What it does                                                                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                          | API (`:8080`) + web (`:5000`) together                                                                                                            |
| `pnpm dev:api` / `pnpm dev:web`     | Run one side only                                                                                                                                 |
| `pnpm build`                        | Typecheck, then build every workspace package that has a build script                                                                             |
| `pnpm typecheck`                    | Typecheck libs, artifacts, and scripts                                                                                                            |
| `pnpm test`                         | Runs workspace `test` scripts (frontend unit, backend unit; live API smoke is separate)                                                           |
| `pnpm lint`                         | Runs workspace `lint` scripts when present; otherwise the format check below (docs/config scope passes; full-codebase lint/format not yet proven) |
| `pnpm format` / `pnpm format:check` | Prettier over docs, README, CI/compose YAML, and root `package.json`                                                                              |
| `pnpm db:migrate` / `pnpm db:seed`  | Apply versioned migrations / seed test accounts from `SEED_*` env vars (via `@workspace/db`)                                                      |

CI (`.github/workflows/ci.yml`) runs frozen install, typecheck, format check, workspace tests, build, dependency audit, and Docker image builds on pushes and pull requests. No CI run is evidenced yet, and Docker builds could not run in the local verification environment — see `docs/project/TEST_RESULTS.md`.

## 6. Project structure

```text
artifacts/freefire-tournament   React/Vite web app (player + admin)
artifacts/api-server            Express API (/api/*)
artifacts/mockup-sandbox        UI mockups (not production)
lib/db                          Drizzle schema + database pool
lib/api-spec                    OpenAPI spec + Orval codegen
lib/api-zod                     Generated Zod schemas
lib/api-client-react            Generated React Query client
scripts                         Workspace helper scripts
docs/project                    Status, bug tracker, decisions, deployment, test evidence
Dockerfile.web / Dockerfile.api Production images
docker-compose.yml              Web + API + PostgreSQL
```

## 7. Deployment

See `docs/project/DEPLOYMENT.md` for architecture options, environment table, migrations, backup/restore, rollback, monitoring, HTTPS, scaling, the payment-compliance blocker, and the per-release acceptance checklist. Nothing in this repository auto-deploys; merging code is not approval to enable real-money features.

## 8. Documentation

| Document                              | Contents                                                                   |
| ------------------------------------- | -------------------------------------------------------------------------- |
| `docs/project/PROJECT_STATUS.md`      | Verdict, module state, phase gates                                         |
| `docs/project/MASTER_TASK_LIST.md`    | Phased task list mapped to tracker IDs                                     |
| `docs/project/BUG_TRACKER.md`         | All 75 audit findings with severity/status/retest                          |
| `docs/project/COMPETITOR_RESEARCH.md` | 12-platform research, matrix, sources (17 Dec 2026)                        |
| `docs/project/FEATURE_DECISIONS.md`   | Essential/competitive/differentiating/future/unnecessary + real-money gate |
| `docs/project/ARCHITECTURE.md`        | Current and target architecture                                            |
| `docs/project/TEST_RESULTS.md`        | Test evidence and retest log                                               |
| `docs/project/DEPLOYMENT.md`          | Deployment and operations guide                                            |
| `docs/project/REMAINING_BLOCKERS.md`  | Launch/money blockers and owner decisions                                  |
| `docs/project/CHANGELOG.md`           | Change history                                                             |

## Author

Zeeshan Ansari — MCA final year. GitHub: [@zeeshan-ansari786](https://github.com/zeeshan-ansari786)
