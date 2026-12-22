import { test } from "node:test";
import assert from "node:assert/strict";
import {
  depositAvailability, errorMessage, filterTournaments, findDuplicateUids, formatMoney,
  paginate, placementPoints, roomWindow, safeReturnUrl, shouldShowRoomCredentials,
  normalizeNotifications, validateAmount, validateResults, validateTeamMembers, withdrawalAvailability,
} from "./product.ts";

test("safeReturnUrl only allows same-origin paths", () => {
  assert.equal(safeReturnUrl("/tournaments/3"), "/tournaments/3");
  assert.equal(safeReturnUrl("https://evil.example"), "/");
  assert.equal(safeReturnUrl("//evil.example"), "/");
  assert.equal(safeReturnUrl("/login?returnTo=/wallet"), "/");
  assert.equal(safeReturnUrl(null), "/");
});

test("deposit requires authoritative valid config, never a fallback", () => {
  assert.equal(depositAvailability(null).enabled, false);
  assert.equal(depositAvailability(undefined, { isError: true }).enabled, false);
  assert.equal(depositAvailability({ upiId: "", upiName: "" }).enabled, false);
  assert.equal(depositAvailability({ upiId: "not-a-upi", upiName: "Arena" }).enabled, false);
  assert.equal(depositAvailability({ upiId: "arena@okbank", upiName: "Arena", realMoneyEnabled: false }).enabled, false);
  assert.equal(depositAvailability({ upiId: "arena@okbank", upiName: "Arena" }).enabled, true);
  assert.equal(withdrawalAvailability({ realMoneyEnabled: false }).enabled, false);
});

test("amount validation enforces min/max/balance and format", () => {
  assert.equal(validateAmount("20", { min: 30 }).error?.includes("at least"), true);
  assert.equal(validateAmount("1,000").value, null);
  assert.equal(validateAmount("150", { balance: 100 }).error?.includes("exceeds"), true);
  assert.equal(validateAmount("250.50", { min: 30 }).value, 250.5);
});

test("team validation catches duplicate and invalid UIDs", () => {
  assert.deepEqual(findDuplicateUids(["12345", "99999", "12345"]), ["12345"]);
  assert.match(validateTeamMembers([{ uid: "12345", name: "Alpha" }, { uid: "12345", name: "Beta" }], 2)!, /Duplicate UID/);
  assert.match(validateTeamMembers([{ uid: "abc", name: "Alpha" }], 1)!, /valid numeric/);
  assert.equal(validateTeamMembers([{ uid: "12345", name: "Alpha" }], 1), null);
});

test("room credentials only inside the single release window", () => {
  const start = "2026-12-20T12:00:00.000Z";
  assert.equal(roomWindow(start, new Date("2026-12-20T11:44:00Z")).state, "too-early");
  assert.equal(roomWindow(start, new Date("2026-12-20T11:45:00Z")).state, "open");
  assert.equal(roomWindow(start, new Date("2026-12-20T12:31:00Z")).state, "closed");
  assert.equal(shouldShowRoomCredentials(start, "123", "pw", new Date("2026-12-20T11:50:00Z")), true);
  assert.equal(shouldShowRoomCredentials(start, "123", "pw", new Date("2026-12-20T10:00:00Z")), false);
  assert.equal(shouldShowRoomCredentials(start, null, "pw", new Date("2026-12-20T11:50:00Z")), false);
});

test("placement points and results reconciliation", () => {
  assert.equal(placementPoints(1), 12);
  assert.equal(placementPoints(0), 0);
  assert.equal(placementPoints(-3), 0);
  const ok = validateResults([{ userId: 1, kills: 5, placement: 1, prize: 500 }, { userId: 2, kills: 2, placement: 2, prize: 300 }], 1000);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.totalPrize, 800);
  const bad = validateResults([{ userId: 1, kills: 5, placement: 1, prize: 900 }, { userId: 1, kills: -1, placement: 1, prize: 200 }], 1000);
  assert.ok(bad.errors.length >= 3);
});

test("tournament filter/sort and pagination", () => {
  const list = [
    { id: 1, title: "Alpha", mapName: "Bermuda", gameMode: "squad", startDateTime: "2026-12-21T10:00:00Z", entryFee: 0, prizePool: 100, maxSlots: 12, filledSlots: 12 },
    { id: 2, title: "Beta", mapName: "Alpine", gameMode: "duo", startDateTime: "2026-12-20T10:00:00Z", entryFee: 50, prizePool: 900, maxSlots: 24, filledSlots: 3 },
  ];
  assert.deepEqual(filterTournaments(list, { fee: "free" }).map(t => t.id), [1]);
  assert.deepEqual(filterTournaments(list, { availability: "open", sort: "prize-high" }).map(t => t.id), [2]);
  assert.deepEqual(filterTournaments(list, { search: "beta" }).map(t => t.id), [2]);
  assert.equal(paginate([1, 2, 3], 9, 2).page, 2);
});

test("formatting and error extraction", () => {
  assert.equal(formatMoney(1000), "₹1,000");
  assert.equal(formatMoney(null), "—");
  assert.equal(errorMessage({ data: { error: "Nope" } }), "Nope");
  assert.equal(errorMessage(new Error("HTTP 500 Internal Server Error: Boom")), "Boom");
});

test("notification envelope normalization prevents page crashes", () => {
  assert.deepEqual(normalizeNotifications({ notifications: [{ id: 1 }], unreadCount: 1 }), [{ id: 1 }]);
  assert.deepEqual(normalizeNotifications([{ id: 2 }]), [{ id: 2 }]);
  assert.deepEqual(normalizeNotifications(null), []);
  assert.deepEqual(normalizeNotifications({ notifications: "bad" }), []);
});
