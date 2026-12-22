#!/usr/bin/env node
/**
 * Live API smoke/integration test against an ISOLATED database.
 * Refuses to run unless DATABASE_URL points at a database whose name
 * contains "test". Resets that database, migrates, seeds env accounts,
 * boots the built API twice (real-money off, then on) and asserts the
 * critical flows end to end.
 *
 *   DATABASE_URL=postgres://frearena@127.0.0.1:55432/frearena_test \
 *     node test/smoke.mjs
 */
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbRoot = path.resolve(root, "../../lib/db");
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL || !/test/.test(new URL(DATABASE_URL).pathname)) {
  console.error("Refusing: DATABASE_URL must point at a *test* database");
  process.exit(1);
}
const PORT = 18099;
const BASE = `http://127.0.0.1:${PORT}/api`;
let passed = 0;
function check(name, cond, extra = "") {
  assert.ok(cond, `${name} ${extra}`);
  passed += 1;
  console.log(`ok ${passed} - ${name}`);
}

function run(cmd, args, env = {}) {
  const r = spawnSync(cmd, args, {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL, NODE_ENV: "test", ...env },
  });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed`);
}

class Client {
  constructor() { this.cookies = new Map(); }
  async req(method, url, { body, headers = {} } = {}) {
    const cookie = [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(BASE + url, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const sc of res.headers.getSetCookie?.() ?? []) {
      const [pair] = sc.split(";");
      const idx = pair.indexOf("=");
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      if (value) this.cookies.set(name, value); else this.cookies.delete(name);
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* keep null */ }
    return { status: res.status, json, headers: res.headers, text };
  }
  get(url, opts) { return this.req("GET", url, opts); }
  post(url, body, headers) { return this.req("POST", url, { body: body ?? {}, headers }); }
  patch(url, body, headers) { return this.req("PATCH", url, { body: body ?? {}, headers }); }
  put(url, body, headers) { return this.req("PUT", url, { body: body ?? {}, headers }); }
}

async function startServer(extraEnv) {
  const child = spawn(process.execPath, [path.join(root, "dist/index.mjs")], {
    cwd: root,
    env: {
      ...process.env, DATABASE_URL, NODE_ENV: "test", PORT: String(PORT),
      SESSION_SECRET: "smoke-test-session-secret-0123456789abcdef",
      EXPOSE_OTP_IN_RESPONSE: "true", RATE_LIMIT_ENABLED: "false",
      SCHEDULER_ENABLED: "false",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (d) => { logs += d; });
  child.stderr.on("data", (d) => { logs += d; });
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${BASE}/healthz`);
      if (r.ok) return { child, logs: () => logs };
    } catch { /* not up yet */ }
    if (child.exitCode !== null) throw new Error(`server exited early:\n${logs}`);
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not start:\n${logs}`);
}

async function stopServer(child) {
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((r) => child.once("exit", r)),
    new Promise((r) => setTimeout(r, 5000)),
  ]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

const inMinutes = (m) => new Date(Date.now() + m * 60_000).toISOString();
const noPii = (obj) => {
  const s = JSON.stringify(obj);
  return !s.includes("@test.local") && !s.includes("whatsappNumber")
    && !s.includes("walletBalance") && !s.includes("passwordHash");
};

async function main() {
  // Reset ONLY the isolated test database (via pg, no psql dependency).
  const pg = (await import(path.join(dbRoot, "node_modules/pg/lib/index.js"))).default;
  const resetClient = new pg.Client({ connectionString: DATABASE_URL });
  await resetClient.connect();
  const { rows } = await resetClient.query("SELECT current_database() AS db");
  if (!/test/.test(rows[0].db)) throw new Error(`refusing to reset ${rows[0].db}`);
  await resetClient.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await resetClient.end();
  run(process.execPath, [path.join(dbRoot, "scripts/migrate.mjs")]);
  run(process.execPath, [path.join(dbRoot, "scripts/seed.mjs")], {
    SEED_ADMIN_EMAIL: "admin@test.local", SEED_ADMIN_PASSWORD: "AdminPass123",
    SEED_TEST_PLAYERS: "4", SEED_TEST_PASSWORD: "PlayerPass123", SEED_TEST_WALLET: "1000",
  });

  // Production must refuse to boot without a strong SESSION_SECRET.
  const prodBoot = spawnSync(process.execPath, [path.join(root, "dist/index.mjs")], {
    cwd: root, timeout: 15000,
    env: { ...process.env, DATABASE_URL, NODE_ENV: "production", PORT: "18098", SESSION_SECRET: "" },
    encoding: "utf8",
  });
  check("production refuses missing SESSION_SECRET",
    prodBoot.status !== 0 && /SESSION_SECRET/.test(prodBoot.stderr + prodBoot.stdout));

  // ── Phase 1: REAL_MONEY_ENABLED=false (default) ─────────────────────────
  let server = await startServer({ REAL_MONEY_ENABLED: "false", CORS_ORIGINS: "https://app.example" });
  try {
    const guest = new Client();
    let r = await guest.get("/healthz");
    check("healthz", r.status === 200 && r.json.status === "ok");
    r = await guest.get("/readyz");
    check("readyz reports migrations + realMoney off",
      r.status === 200 && r.json.migrationsApplied >= 2 && r.json.realMoneyEnabled === false);
    check("security headers present", r.headers.get("x-content-type-options") === "nosniff"
      && Boolean(r.headers.get("content-security-policy")));
    r = await guest.get("/payment-config");
    check("payment-config has no hardcoded fallback",
      r.json.upiId === null && r.json.configured === false && r.json.depositsEnabled === false);
    r = await guest.get("/support-config");
    check("support-config has no hardcoded fallback", r.json.instagram === null && r.json.whatsapp === null);
    r = await guest.get("/tournaments", { headers: { Origin: "https://evil.example" } });
    check("CORS does not reflect arbitrary origin",
      r.headers.get("access-control-allow-origin") !== "https://evil.example");
    r = await guest.get("/tournaments", { headers: { Origin: "https://app.example" } });
    check("CORS reflects allowlisted origin with credentials",
      r.headers.get("access-control-allow-origin") === "https://app.example"
      && r.headers.get("access-control-allow-credentials") === "true");
    r = await guest.post("/auth/login", { email: "player1@test.local", password: "PlayerPass123" },
      { Origin: "https://evil.example" });
    check("CSRF: cross-site POST blocked", r.status === 403 && r.json.code === "CSRF_BLOCKED");

    // Registration + OTP flow for a fresh user.
    const newbie = new Client();
    r = await newbie.post("/auth/register", {
      username: "newbie1", email: "Newbie@Test.local", password: "NewbiePass123",
      freeFireUid: "700000001", inGameName: "NEWBIE", whatsappNumber: "+919999999999",
    });
    check("register sends OTP (email normalized)", r.status === 200 && r.json.requiresVerification && r.json.devOtp);
    const otp = r.json.devOtp;
    r = await newbie.post("/auth/verify-otp", { email: "newbie@test.local", otp: "000000" === otp ? "111111" : "000000" });
    check("wrong OTP rejected", r.status === 400);
    r = await newbie.post("/auth/verify-otp", { email: "newbie@test.local", otp });
    check("OTP verify creates user + session", r.status === 200 && r.json.user.email === "newbie@test.local");
    r = await newbie.get("/auth/me");
    check("me returns self with wallet", r.status === 200 && r.json.walletBalance === 0);
    r = await newbie.get("/auth/csrf-token");
    check("csrf token issued", r.status === 200 && r.json.csrfToken.length >= 32);

    // OTP attempt lockout: 5 wrong guesses burn the code.
    const lockme = new Client();
    r = await lockme.post("/auth/register", {
      username: "lockme1", email: "lockme@test.local", password: "LockmePass123",
      freeFireUid: "700000002", inGameName: "LOCKME", whatsappNumber: "+919999999998",
    });
    const lockOtp = r.json.devOtp;
    const wrongOtp = lockOtp === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      await lockme.post("/auth/verify-otp", { email: "lockme@test.local", otp: wrongOtp });
    }
    r = await lockme.post("/auth/verify-otp", { email: "lockme@test.local", otp: lockOtp });
    check("OTP burned after max attempts", r.status === 400 || r.status === 429);

    const admin = new Client();
    r = await admin.post("/auth/login", { email: "admin@test.local", password: "AdminPass123" });
    check("admin login", r.status === 200 && r.json.user.isAdmin === true);
    const p1 = new Client(); const p2 = new Client(); const p3 = new Client();
    for (const [client, n] of [[p1, 1], [p2, 2], [p3, 3]]) {
      r = await client.post("/auth/login", { email: `player${n}@test.local`, password: "PlayerPass123" });
      assert.equal(r.status, 200, `player${n} login`);
    }
    check("seeded players login", true);

    // Free tournament starting in 10 minutes (inside room window).
    r = await admin.post("/tournaments", {
      title: "Free Solo Clash", prizePool: 0, entryFee: 0,
      startDateTime: inMinutes(10), maxSlots: 12, gameMode: "solo", mapName: "Bermuda",
    });
    check("admin creates free tournament", r.status === 201, JSON.stringify(r.json));
    const freeId = r.json.id;
    r = await admin.post(`/tournaments/${freeId}/room`, { roomId: "ROOM42", roomPassword: "pw42" });
    check("admin sets room", r.status === 200 && r.json.roomId === "ROOM42");
    r = await guest.get("/tournaments?status=upcoming&search=Free%20Solo");
    check("list search works and hides room credentials",
      r.json.tournaments.length === 1 && r.json.tournaments[0].roomId === null
      && r.json.tournaments[0].roomPassword === null);
    r = await guest.get(`/tournaments/${freeId}`);
    check("guest detail hides room", r.json.roomId === null && r.json.roomAvailable === true);
    r = await p1.post(`/tournaments/${freeId}/register`, {}, { "Idempotency-Key": "smoke-free-reg-1" });
    check("free registration confirmed, no room in response",
      r.status === 201 && r.json.registrationStatus === "confirmed" && r.json.tournament.roomId === null,
      JSON.stringify(r.json));
    const regId = r.json.id;
    r = await p1.post(`/tournaments/${freeId}/register`, {}, { "Idempotency-Key": "smoke-free-reg-1" });
    check("idempotent registration replay", r.status === 201 && r.json.id === regId);
    r = await p1.get(`/tournaments/${freeId}`);
    check("registered player sees room inside window", r.json.roomId === "ROOM42");
    r = await p2.get(`/tournaments/${freeId}`);
    check("unregistered player does not see room", r.json.roomId === null);
    r = await p1.post(`/tournaments/${freeId}/check-in`, {});
    check("check-in works", r.status === 200 && Boolean(r.json.checkedInAt));
    r = await p1.get("/my-matches");
    check("my-matches shows room to checked-in registrant",
      r.json.matches[0].tournament.roomId === "ROOM42");

    // Paid flows are gated while real money is disabled.
    r = await admin.post("/tournaments", {
      title: "Paid Solo Cup", prizePool: 500, entryFee: 100,
      startDateTime: inMinutes(180), maxSlots: 12, gameMode: "solo",
    });
    const paidId = r.json.id;
    check("paid tournament can be created for planning", r.status === 201 && r.json.realMoneyEnabled === false);
    r = await p1.post(`/tournaments/${paidId}/register`, {});
    check("paid registration gated 403", r.status === 403 && r.json.code === "REAL_MONEY_DISABLED");
    r = await p1.post("/wallet/deposit", { amount: 200, transactionRef: "UTRSMOKE001" });
    check("deposit gated 403", r.status === 403 && r.json.code === "REAL_MONEY_DISABLED");
    r = await p1.post("/wallet/withdraw", { amount: 100, upiId: "player1@okbank" });
    check("withdrawal gated 403", r.status === 403);

    // Validation + error shape.
    r = await guest.get("/tournaments/1abc");
    check("non-numeric id rejected as JSON", r.status === 400 && Boolean(r.json.code));
    r = await guest.get("/tournaments?status=bogus");
    check("invalid filter rejected", r.status === 400);
    r = await guest.get("/no-such-route");
    check("unknown route JSON 404", r.status === 404 && r.json.code === "NOT_FOUND" && Boolean(r.json.requestId));
    r = await guest.post("/auth/login", { email: "player1@test.local", password: "PlayerPass123", unexpected: true });
    check("unknown body field rejected with error contract", r.status === 400 && Boolean(r.json.code) && Boolean(r.json.requestId));
    const malformed = await fetch(`${BASE}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{not-json" });
    const malformedJson = await malformed.json().catch(() => null);
    check("malformed JSON rejected with error contract", malformed.status === 400 && Boolean(malformedJson?.code) && Boolean(malformedJson?.requestId));
    r = await guest.get("/tournaments?limit=10000");
    check("pagination limit is bounded", (r.status === 200 && r.json.limit <= 100) || r.status === 400);
    r = await p1.post("/tournaments", { title: "Nope", startDateTime: inMinutes(60), maxSlots: 4 });
    check("non-admin cannot create tournament", r.status === 403);

    // Store ids for phase 2 via globals on the client objects.
    globalThis.__ids = { freeId, paidId };
    globalThis.__clients = { admin, p1, p2, p3, guest, newbie };
  } finally {
    await stopServer(server.child);
  }

  // ── Phase 2: REAL_MONEY_ENABLED=true ────────────────────────────────────
  server = await startServer({ REAL_MONEY_ENABLED: "true" });
  try {
    const { paidId } = globalThis.__ids;
    const admin = new Client(); const p1 = new Client(); const p2 = new Client(); const p3 = new Client();
    await admin.post("/auth/login", { email: "admin@test.local", password: "AdminPass123" });
    const login = async (c, n) => c.post("/auth/login", { email: `player${n}@test.local`, password: "PlayerPass123" });
    await login(p1, 1); await login(p2, 2); await login(p3, 3);

    let r = await p1.get("/wallet");
    check("wallet starts at seeded 1000", r.json.walletBalance === 1000);

    // Deposit claim -> duplicate reference -> approval exactly once.
    r = await p1.post("/wallet/deposit", { amount: 200, transactionRef: "UTRSMOKE001" },
      { "Idempotency-Key": "smoke-dep-1" });
    check("deposit claim pending, balance unmoved",
      r.status === 201 && r.json.walletBalance === 1000 && r.json.transaction.status === "pending");
    const depId = r.json.transaction.id;
    r = await p2.post("/wallet/deposit", { amount: 200, transactionRef: "UTRSMOKE001" });
    check("duplicate UTR rejected", r.status === 409, JSON.stringify(r.json));
    r = await admin.post(`/admin/financial/${depId}/approve`, { action: "approve" });
    check("deposit approval credits once", r.status === 200 && r.json.walletBalance === 1200);
    r = await admin.post(`/admin/financial/${depId}/approve`, { action: "approve" });
    check("second approval rejected", r.status === 409 && r.json.code === "ALREADY_PROCESSED");
    r = await p1.get("/wallet");
    check("wallet reflects single credit", r.json.walletBalance === 1200);

    // Withdrawal debit -> rejection refunds.
    r = await p1.post("/wallet/withdraw", { amount: 300, upiId: "player1@okbank" });
    check("withdrawal debits into pending", r.status === 201 && r.json.walletBalance === 900);
    const wdId = r.json.transaction.id;
    check("withdrawal response hides UPI in description", !JSON.stringify(r.json.transaction.description).includes("okbank"));
    r = await admin.post(`/admin/financial/${wdId}/approve`, { action: "reject", reason: "test" });
    check("withdrawal rejection refunds", r.status === 200 && r.json.walletBalance === 1200);

    // Paid registration charges exactly once (idempotent retry).
    r = await p1.post(`/tournaments/${paidId}/register`, {}, { "Idempotency-Key": "smoke-paid-reg-1" });
    check("paid registration charges entry fee", r.status === 201 && r.json.charged === 100);
    r = await p1.post(`/tournaments/${paidId}/register`, {}, { "Idempotency-Key": "smoke-paid-reg-1" });
    check("paid registration replay does not double-charge", r.status === 201);
    r = await p1.get("/wallet");
    check("wallet debited once", r.json.walletBalance === 1100);
    r = await p2.post(`/tournaments/${paidId}/register`, {});
    check("second player registers paid", r.status === 201);

    // Duplicate UID across teams.
    r = await admin.post("/tournaments", {
      title: "Duo Cup", prizePool: 0, entryFee: 0,
      startDateTime: inMinutes(540), maxSlots: 12, gameMode: "duo",
    });
    const duoId = r.json.id;
    r = await p1.post(`/tournaments/${duoId}/register`, {
      teamMembers: [
        { uid: "800000001", name: "TEST1", self: true },
        { uid: "800000002", name: "TEST2" },
      ],
    });
    check("duo registration with team", r.status === 201, JSON.stringify(r.json));
    r = await p3.post(`/tournaments/${duoId}/register`, {
      teamMembers: [
        { uid: "800000003", name: "TEST3", self: true },
        { uid: "800000002", name: "TEST2" },
      ],
    });
    check("duplicate UID in another team rejected", r.status === 409 && r.json.code === "DUPLICATE_UID");

    // Waitlist + promotion on cancellation.
    r = await admin.post("/tournaments", {
      title: "Tiny Free Cup", prizePool: 0, entryFee: 0,
      startDateTime: inMinutes(720), maxSlots: 2, gameMode: "solo",
    });
    const tinyId = r.json.id;
    await p1.post(`/tournaments/${tinyId}/register`, {});
    await p2.post(`/tournaments/${tinyId}/register`, {});
    r = await p3.post(`/tournaments/${tinyId}/register`, {});
    check("full tournament returns waitlist offer", r.status === 409 && r.json.code === "TOURNAMENT_FULL");
    r = await p3.post(`/tournaments/${tinyId}/waitlist`, {});
    check("waitlist join", r.status === 201 && r.json.position === 1);
    r = await p1.post(`/tournaments/${tinyId}/cancel-registration`, {});
    check("cancel promotes waitlist", r.status === 200 && r.json.promotedFromWaitlist === 1);
    r = await p3.get(`/tournaments/${tinyId}`);
    check("promoted player is registered", r.json.isRegistered === true);

    // Results settlement + correction without double-counting.
    const me1 = (await p1.get("/auth/me")).json;
    const me2 = (await p2.get("/auth/me")).json;
    const entries = [
      { userId: me1.id, kills: 5, placement: 1, prize: 300 },
      { userId: me2.id, kills: 2, placement: 2, prize: 100 },
    ];
    r = await admin.post(`/tournaments/${paidId}/leaderboard`, { entries, verificationStatus: "verified" });
    check("results settled with points breakdown",
      r.status === 200 && r.json[0].totalPoints === 17 && r.json[0].pointsBreakdown.placementPoints === 12);
    r = await p1.get("/wallet");
    check("prize credited to wallet", r.json.walletBalance === 1400);
    r = await admin.post(`/tournaments/${paidId}/leaderboard`, { entries, verificationStatus: "verified" });
    check("identical correction accepted", r.status === 200);
    r = await p1.get("/wallet");
    check("correction does not double-credit", r.json.walletBalance === 1400);
    r = await p1.get(`/players/${me1.id}`);
    check("matches counted once, profile has no PII",
      r.json.matchesPlayed === 1 && noPii(r.json));
    r = await admin.post(`/tournaments/${paidId}/leaderboard`, {
      entries: [
        { userId: me1.id, kills: 5, placement: 1, prize: 200 },
        { userId: me2.id, kills: 2, placement: 2, prize: 100 },
      ],
    });
    r = await p1.get("/wallet");
    check("prize reduction debits the delta", r.json.walletBalance === 1300);
    r = await admin.post(`/tournaments/${paidId}/leaderboard`, {
      entries: [{ userId: me1.id, kills: 1, placement: 1, prize: 9999 }],
    });
    check("prize over pool rejected before writing", r.status === 400);
    r = await new Client().get(`/tournaments/${paidId}/leaderboard`);
    check("prior results survive invalid submission", r.json.length === 2 && noPii(r.json));
    r = await new Client().get("/leaderboard/global?page=1&limit=5");
    check("global leaderboard has no PII", r.status === 200 && noPii(r.json));
    r = await new Client().get("/leaderboard/stats");
    check("stats are real counts (no 300 floor)", r.json.totalPlayers >= 5 && r.json.totalPlayers < 300);

    // Reports, support, LFT, notifications.
    r = await p1.post("/reports", {
      reportedUserId: me2.id, tournamentId: paidId,
      reason: "teaming", description: "Suspected teaming in the final zone",
    });
    check("report created without PII leak", r.status === 201 && noPii(r.json));
    const reportId = r.json.id;
    r = await admin.patch(`/reports/${reportId}`, { status: "resolved", resolution: "Reviewed, no violation" });
    check("admin resolves report", r.status === 200 && r.json.status === "resolved");
    r = await p1.post("/support/tickets", {
      subject: "Prize question", category: "payment", message: "When will my prize arrive?",
    });
    check("support ticket created", r.status === 201 && Boolean(r.json.ticketId));
    r = await p1.post("/looking-for-team", { mode: "squad", role: "rusher", message: "Need two more" });
    check("looking-for-team post", r.status === 201 && r.json.contact === null);
    r = await new Client().get("/looking-for-team");
    check("LFT list public without contact PII", r.json.posts.length >= 1 && noPii(r.json));
    r = await p1.get("/notifications");
    check("targeted notifications with unread count",
      r.status === 200 && r.json.notifications.length > 0 && typeof r.json.unreadCount === "number");
    r = await p1.post("/notifications/read-all", {});
    check("mark all read", r.status === 200);
    r = await p1.get("/notifications?unreadOnly=true");
    check("unread filter empties after read-all", r.json.unreadCount === 0);

    // Organizer trust + audit log.
    r = await new Client().get(`/organizers/${(await admin.get("/auth/me")).json.id}`);
    check("organizer trust endpoint", r.status === 200 && typeof r.json.trustScore === "number"
      && Boolean(r.json.breakdown));
    r = await admin.get("/admin/audit-logs?limit=5");
    check("audit logs recorded", r.status === 200 && r.json.total > 0);
    r = await p1.post(`/tournaments/${paidId}/leaderboard/dispute`, { reason: "Please review my placement and kill count evidence." });
    check("result dispute opens review ticket", r.status === 201 && Boolean(r.json.ticketId));
    const meForManualEdit = (await p2.get("/auth/me")).json;
    r = await admin.put(`/admin/leaderboard/${meForManualEdit.id}`, { matchesPlayed: meForManualEdit.matchesPlayed });
    check("manual leaderboard edit requires reason", r.status === 400);
    r = await admin.put(`/admin/leaderboard/${meForManualEdit.id}`, { matchesPlayed: meForManualEdit.matchesPlayed, reason: "Smoke verification of manual correction audit" });
    check("manual leaderboard edit with reason succeeds", r.status === 200);

    // Concurrency: last slots and wallet balance cannot be oversold.
    r = await admin.post("/tournaments", {
      title: "Race Cup", prizePool: 0, entryFee: 0,
      startDateTime: inMinutes(900), maxSlots: 2, gameMode: "solo",
    });
    const raceId = r.json.id;
    const p4race = new Client();
    await p4race.post("/auth/login", { email: "player4@test.local", password: "PlayerPass123" });
    const raceResults = await Promise.all([p1, p2, p3, p4race].map((c) =>
      c.post(`/tournaments/${raceId}/register`, {})));
    check("concurrent registrations fill exactly maxSlots",
      raceResults.filter((x) => x.status === 201).length === 2
      && raceResults.filter((x) => x.status === 409).length === 2,
      JSON.stringify(raceResults.map((x) => x.status)));
    const wdResults = await Promise.all([
      p1.post("/wallet/withdraw", { amount: 1000, upiId: "player1@okbank" }),
      p1.post("/wallet/withdraw", { amount: 1000, upiId: "player1@okbank" }),
    ]);
    check("concurrent withdrawals cannot double-spend",
      wdResults.filter((x) => x.status === 201).length === 1
      && wdResults.filter((x) => x.status === 402).length === 1,
      JSON.stringify(wdResults.map((x) => x.status)));
    r = await p1.get("/wallet");
    check("balance after race is exact", r.json.walletBalance === 300);

    // Password recovery revokes old sessions.
    const p4 = new Client();
    await p4.post("/auth/login", { email: "player4@test.local", password: "PlayerPass123" });
    r = await p4.get("/auth/me");
    check("p4 session works before reset", r.status === 200);
    r = await new Client().post("/auth/forgot-password", { email: "player4@test.local" });
    check("forgot-password issues OTP", r.status === 200 && Boolean(r.json.devOtp));
    r = await new Client().post("/auth/reset-password", {
      email: "player4@test.local", otp: r.json.devOtp, password: "NewPlayerPass123",
    });
    check("reset-password works", r.status === 200);
    r = await p4.get("/auth/me");
    check("old session revoked after reset", r.status === 401);
    r = await new Client().post("/auth/login", { email: "player4@test.local", password: "NewPlayerPass123" });
    check("login with new password", r.status === 200);

    // Admin config + validated uploads (magic bytes, not MIME/filename).
    r = await admin.req("PUT", "/admin/config", { body: { upiId: "frearena@okbank", upiName: "FREARENA" } });
    check("admin sets payment config", r.status === 200);
    r = await new Client().get("/payment-config");
    check("payment-config reflects admin config",
      r.json.configured === true && r.json.depositsEnabled === true && r.json.upiId === "frearena@okbank");
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const form = new FormData();
    form.append("qrCode", new Blob(["<html>evil</html>"], { type: "image/png" }), "qr.png");
    let up = await fetch(`${BASE}/admin/config/qr-code`, {
      method: "POST", headers: { Cookie: [...admin.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ") },
      body: form,
    });
    check("HTML disguised as PNG rejected by magic bytes", up.status === 400);
    const form2 = new FormData();
    form2.append("qrCode", new Blob([png], { type: "image/png" }), "qr.html");
    up = await fetch(`${BASE}/admin/config/qr-code`, {
      method: "POST", headers: { Cookie: [...admin.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ") },
      body: form2,
    });
    const upJson = await up.json();
    check("real PNG accepted with safe extension", up.status === 200 && upJson.qrCodeUrl.endsWith(".png"));
    const qrRes = await fetch(`http://127.0.0.1:${PORT}${upJson.qrCodeUrl}`);
    check("public QR served with nosniff", qrRes.status === 200
      && qrRes.headers.get("x-content-type-options") === "nosniff");

    // Deposit with private proof: owner/admin only.
    const depForm = new FormData();
    depForm.append("amount", "150");
    depForm.append("transactionRef", "UTRPROOF001");
    depForm.append("proof", new Blob([png], { type: "image/png" }), "proof.png");
    up = await fetch(`${BASE}/wallet/deposit`, {
      method: "POST", headers: { Cookie: [...p2.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ") },
      body: depForm,
    });
    const depJson = await up.json();
    check("deposit with proof accepted", up.status === 201 && depJson.transaction.hasProof === true,
      JSON.stringify(depJson));
    const proofId = depJson.transaction.id;
    r = await p2.get(`/wallet/transactions/${proofId}/proof`);
    check("owner can download proof", r.status === 200);
    r = await p3.get(`/wallet/transactions/${proofId}/proof`);
    check("other player cannot download proof", r.status === 404);
    r = await new Client().get(`/wallet/transactions/${proofId}/proof`);
    check("guest cannot download proof", r.status === 401);

    // Tournament cancellation refunds everyone; kick refunds exactly once.
    r = await admin.post("/tournaments", {
      title: "Cancel Cup", prizePool: 200, entryFee: 50,
      startDateTime: inMinutes(1200), maxSlots: 12, gameMode: "solo",
    });
    const cancelId = r.json.id;
    const p2Before = (await p2.get("/wallet")).json.walletBalance;
    r = await p2.post(`/tournaments/${cancelId}/register`, {});
    check("register for cancel cup", r.status === 201 && r.json.charged === 50);
    r = await admin.req("DELETE", `/tournaments/${cancelId}`, { body: { reason: "smoke" } });
    check("tournament delete cancels with refunds",
      r.status === 200 && r.json.refundedTotal === 50 && r.json.registrationsCancelled === 1);
    r = await p2.get("/wallet");
    check("cancellation refund restored balance", r.json.walletBalance === p2Before);
    r = await p2.get(`/tournaments/${cancelId}`);
    check("deleted tournament is gone", r.status === 404);

    r = await admin.post("/tournaments", {
      title: "Kick Cup", prizePool: 200, entryFee: 50,
      startDateTime: inMinutes(1440), maxSlots: 12, gameMode: "solo",
    });
    const kickId = r.json.id;
    const p3Before = (await p3.get("/wallet")).json.walletBalance;
    r = await p3.post(`/tournaments/${kickId}/register`, {});
    const kickRegId = r.json.id;
    r = await admin.post(`/tournaments/${kickId}/players/${kickRegId}/kick`, { reason: "smoke" });
    check("kick refunds entry fee", r.status === 200 && r.json.refunded === 50);
    r = await admin.post(`/tournaments/${kickId}/players/${kickRegId}/kick`, { reason: "smoke" });
    check("repeat kick is idempotent", r.status === 200 && r.json.refunded === 0);
    r = await p3.get("/wallet");
    check("kick refund restored balance once", r.json.walletBalance === p3Before);

    // Broadcast notification + account self-deletion (soft-delete).
    r = await admin.post("/notifications", { type: "system", title: "Hello", message: "Welcome to FREARENA" });
    check("admin broadcast notification", r.status === 201);
    r = await new Client().get("/notifications");
    check("guest sees broadcast", r.json.notifications.some((n) => n.title === "Hello"));
    const newbie2 = new Client();
    await newbie2.post("/auth/login", { email: "newbie@test.local", password: "NewbiePass123" });
    r = await newbie2.req("DELETE", "/auth/me", { body: { password: "wrong-password" } });
    check("account delete requires password", r.status === 401);
    r = await newbie2.req("DELETE", "/auth/me", { body: { password: "NewbiePass123" } });
    check("account soft-deleted", r.status === 200);
    r = await new Client().post("/auth/login", { email: "newbie@test.local", password: "NewbiePass123" });
    check("deleted account cannot login", r.status === 401);

    // Ban enforcement.
    r = await admin.post(`/admin/users/${me2.id}/ban`, { banned: true, reason: "smoke test" });
    check("admin bans user", r.status === 200 && r.json.isBanned === true);
    r = await p2.get("/auth/me");
    check("banned session rejected", r.status === 401 || r.status === 403);
    r = await admin.post(`/admin/users/${me2.id}/ban`, { banned: false });
    check("admin unbans user", r.status === 200 && r.json.isBanned === false);
  } finally {
    await stopServer(server.child);
  }
  // ── Phase 3: CSRF_TOKEN_REQUIRED=true ───────────────────────────────────
  server = await startServer({ CSRF_TOKEN_REQUIRED: "true" });
  try {
    const c = new Client();
    let r = await c.post("/auth/login", { email: "player1@test.local", password: "PlayerPass123" });
    check("CSRF token mode blocks tokenless POST", r.status === 403 && r.json.code === "CSRF_BLOCKED");
    r = await c.get("/auth/csrf-token");
    const token = r.json.csrfToken;
    check("CSRF token issued in token mode", Boolean(token));
    r = await c.post("/auth/login", { email: "player1@test.local", password: "PlayerPass123" },
      { "X-CSRF-Token": token });
    check("CSRF token mode allows token POST", r.status === 200);
  } finally {
    await stopServer(server.child);
  }
  console.log(`\nSMOKE PASS: ${passed} checks`);
}

main().catch((err) => {
  console.error("SMOKE FAIL:", err.message);
  process.exit(1);
});
