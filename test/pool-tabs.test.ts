import { test } from "node:test";
import assert from "node:assert/strict";
import { bestYield, defaultTabSort, isBestYield, listedFeeRange, netPerPH, payoutTab, poolPayouts, poolRowKey, sortTabRows, tabBestMarks, tabColumns, tabRankedYield, tabRows, weekLuckBlocks } from "../src/pool-comparison.ts";
import { parsePoolCostRoute, parsePoolTab, poolTabHref } from "../src/pool-cost-route.ts";
import type { PoolOverview, PoolPayout } from "../src/types.ts";

// Shaped like the 2026-11-25 snapshot: two pools with both kinds of payout (Peryn, Pearl Fortune), PPS-only, PROP-only, a PPS
// pool without a measured Real Cost (skypool) and a PPLNS pool whose week is too small to measure (Jetski).
const THEORY = 10;
const payout = (scheme: string | null, fee: number, realFeePercent: number | null = null, grossPerPH = THEORY): PoolPayout =>
  ({ scheme, fee, grossPerPH, realFeePercent, estimated: true, solo: false }) as PoolPayout;
const week = (ratio: number, blocks: number, expectedBlocks: number) => ({ "7d": { ratio, blocks, expectedBlocks, grossPerPH: ratio * THEORY,
  theoreticalPerPH: THEORY, start: 0, end: 604800, covered: 604800 } });
const pool = (id: string, hashrate: number, payouts: PoolPayout[], extra: Partial<PoolOverview> = {}) => ({
  id, name: id, url: "", hashrate, pps: false, solo: false, trustworthy: true, theoreticalEarningsPerPH: THEORY,
  scheme: payouts[0]?.scheme ?? null, fee: payouts[0]?.fee ?? null, devFee: null, payouts, ...extra }) as unknown as PoolOverview;
const kryptex = pool("Kryptex", 44, [payout("PPS+", 3, 6.9)], { pps: true, trustworthy: false });
const peryn = pool("Peryn", 12, [payout("PPS+", 2, 2.16), payout("PPLNS", 1)], { scheme: "PPLNS", fee: 1, luck: week(0.99, 301, 305) });
const lucky = pool("Lucky Pool", 8.4, [payout("PROP", 1, 9.83)], { luck: week(0.86, 247, 287) });
const fortune = pool("Pearl Fortune", 8.3, [payout("PPS", 4, 4), payout("PPLNS", 2, 2.39)], { scheme: "PPLNS", fee: 2, luck: week(0.997, 280, 282) });
const f2pool = pool("F2Pool", 4.1, [payout("PPS", 1, 4.34)], { pps: true, trustworthy: false });
const jetski = pool("Jetski", 1.2, [payout("PPLNS", 1)], { luck: week(0.86, 32, 37) });
const skypool = pool("skypool.org", 0.4, [payout("PPS", 1)], { pps: true, trustworthy: false });
const solo = pool("Solo", 0.1, [payout("SOLO", 1)], { solo: true });
const rows = [kryptex, peryn, lucky, fortune, f2pool, jetski, skypool, solo];
const names = (list: PoolOverview[]) => list.map((r) => `${r.name} ${r.scheme}`);

test("pool tabs: a pool with two payouts is a row on each tab, with that payout's scheme, fee and PPS flag", () => {
  assert.deepEqual(names(tabRows(rows, "pps")), ["Kryptex PPS+", "Peryn PPS+", "Pearl Fortune PPS", "F2Pool PPS", "skypool.org PPS"]);
  assert.deepEqual(names(tabRows(rows, "pplns")), ["Peryn PPLNS", "Lucky Pool PROP", "Pearl Fortune PPLNS", "Jetski PPLNS"]);
  assert.equal(tabRows(rows, "all"), rows);
  const [perynPps] = tabRows([peryn], "pps"), [perynPplns] = tabRows([peryn], "pplns");
  assert.deepEqual([perynPps.fee, perynPps.pps, perynPps.payouts!.length], [2, true, 1]);
  assert.deepEqual([perynPplns.fee, perynPplns.pps, perynPplns.payouts!.length], [1, false, 1]);
  // The split row keeps the pool's id (its Real Cost page, warnings) and gets a key of its own.
  assert.equal(perynPps.id, peryn.id);
  assert.notEqual(poolRowKey(perynPps), poolRowKey(perynPplns));
  assert.equal(new Set(tabRows(rows, "pps").map(poolRowKey)).size, 5);
  // PPLNS rows keep the 7-day luck figure; the PPS row is quoted at the network figure.
  assert.equal(poolPayouts(perynPplns)[0].weekly, true);
  assert.equal(poolPayouts(perynPps)[0].grossPerPH, THEORY);
  // The source rows are not touched.
  assert.equal(peryn.payouts!.length, 2);
  assert.equal(peryn.pps, false);
});

test("pool tabs: a payout without a scheme follows its row's, then the row's PPS flag; SOLO is on neither tab", () => {
  const unnamed = pool("Old", 1, [payout(null, 1)], { scheme: "PROP" });
  const flagged = pool("Flag", 1, [payout(null, 1)], { scheme: null, pps: true });
  assert.equal(payoutTab(unnamed, unnamed.payouts![0]), "pplns");
  assert.equal(payoutTab(flagged, flagged.payouts![0]), "pps");
  assert.equal(payoutTab(solo, solo.payouts![0]), null);
  // An old snapshot without payouts is listed whole on its tab.
  const legacy = { ...pool("Legacy", 1, []), payouts: undefined, scheme: "PPS+", fee: 2, pps: true, earningsPerPH: 9 } as unknown as PoolOverview;
  assert.deepEqual(names(tabRows([legacy], "pps")), ["Legacy PPS+"]);
  assert.deepEqual(tabRows([legacy], "pplns"), []);
});

test("pool tabs: scheme tabs open on Real Cost, lowest first; by yield, rows without one come last", () => {
  assert.deepEqual(defaultTabSort("all"), { key: "hashrate", ascending: false });
  assert.deepEqual(defaultTabSort("pps"), { key: "realFee", ascending: true });
  const pps = tabRows(rows, "pps");
  assert.deepEqual(names(sortTabRows(pps, "pps", "realFee", true)), ["Peryn PPS+", "Pearl Fortune PPS", "F2Pool PPS", "Kryptex PPS+", "skypool.org PPS"]);
  // skypool's 1% list fee is the highest take-home, but it has no measured Real Cost: still last.
  assert.ok(netPerPH(skypool.payouts![0], skypool)! > netPerPH(peryn.payouts![0], tabRows([peryn], "pps")[0])!);
  assert.equal(names(sortTabRows(pps, "pps", "earnings", false)).at(-1), "skypool.org PPS");
  // Without a Real Cost, the larger pool (Peryn) before the smaller (Jetski), in either direction.
  assert.deepEqual(names(sortTabRows(tabRows(rows, "pplns"), "pplns", "realFee", true)), ["Pearl Fortune PPLNS", "Lucky Pool PROP", "Peryn PPLNS", "Jetski PPLNS"]);
  assert.deepEqual(names(sortTabRows(tabRows(rows, "pplns"), "pplns", "realFee", false)), ["Lucky Pool PROP", "Pearl Fortune PPLNS", "Peryn PPLNS", "Jetski PPLNS"]);
  // By yield Peryn's PPLNS (no Real Cost) keeps the most but comes after the measured ones.
  assert.deepEqual(names(sortTabRows(tabRows(rows, "pplns"), "pplns", "earnings", false)), ["Pearl Fortune PPLNS", "Lucky Pool PROP", "Peryn PPLNS", "Jetski PPLNS"]);
  // The all tab sorts as it always did.
  assert.equal(sortTabRows(rows, "all", "earnings", false)[0].name, "skypool.org");
});

test("pool tabs: the green mark compares PPS with PPS, and only rows with a measured Real Cost on scheme tabs", () => {
  const pps = tabRows(rows, "pps"), pplns = tabRows(rows, "pplns");
  // PPS: Peryn's 2.16% keeps the most; skypool (unmeasured) is never marked.
  assert.equal(bestYield(pps, "pps"), THEORY * (1 - 0.0216));
  assert.equal(tabRankedYield(skypool, skypool.payouts![0], "pps"), null);
  // PPLNS / PROP: Peryn's PPLNS keeps the most but has no Real Cost, so Pearl Fortune (listed first) is marked.
  const perynPplns = tabRows([peryn], "pplns")[0];
  assert.equal(tabRankedYield(perynPplns, poolPayouts(perynPplns)[0], "pplns"), null);
  assert.equal(bestYield(pplns, "pplns"), 0.997 * THEORY * 0.98);
  // The all tab marks both: #1 measured PPS (Peryn PPS+) AND #1 trustworthy PPLNS/PROP (Peryn PPLNS); skypool stays unmarked.
  assert.equal(bestYield(rows), 0.99 * THEORY * 0.99);
  assert.equal(bestYield(rows, "all"), bestYield(rows));
  const allMarks = tabBestMarks(rows, "all");
  assert.deepEqual(allMarks, { pps: THEORY * (1 - 0.0216), pplns: 0.99 * THEORY * 0.99 });
  assert.equal(isBestYield(peryn, poolPayouts(peryn)[0], allMarks, "all"), true);
  assert.equal(isBestYield(peryn, poolPayouts(peryn)[1], allMarks, "all"), true);
  assert.equal(isBestYield(skypool, poolPayouts(skypool)[0], allMarks, "all"), false);
  assert.equal(isBestYield(fortune, poolPayouts(fortune)[0], allMarks, "all"), false);
  assert.equal(isBestYield(fortune, poolPayouts(fortune)[1], allMarks, "all"), false);
});

test("pool tab cards: the list fees come from the rows", () => {
  assert.deepEqual(listedFeeRange(rows, "pps"), { min: 1, max: 4 });
  assert.deepEqual(listedFeeRange(rows, "pplns"), { min: 1, max: 2 });
  assert.equal(listedFeeRange([], "pplns"), null);
});

test("pool tabs: columns and the 7-day luck figure", () => {
  assert.deepEqual(tabColumns("pps"), ["name", "hashrate", "trend", "earnings", "fee", "realFee"]);
  assert.deepEqual(tabColumns("pplns"), ["name", "hashrate", "trend", "earnings", "luck", "fee", "realFee", "orphans", "lastBlock"]);
  assert.ok(tabColumns("all").includes("blocks") && !tabColumns("all").includes("luck"));
  assert.deepEqual(weekLuckBlocks(fortune), { ratio: 0.997, blocks: 280, expected: 282 });
  assert.equal(weekLuckBlocks(kryptex), null);
  // Other sorts are plain: by luck, Peryn (no Real Cost) sits where its luck puts it.
  assert.deepEqual(names(sortTabRows(tabRows(rows, "pplns"), "pplns", "luck", false)), ["Pearl Fortune PPLNS", "Peryn PPLNS", "Jetski PPLNS", "Lucky Pool PROP"]);
});

test("pool tab addresses: #pools, #pools/pps, #pools/pplns; Real Cost pages unaffected", () => {
  assert.equal(parsePoolTab("#pools"), "all");
  assert.equal(parsePoolTab("#pools/pps"), "pps");
  assert.equal(parsePoolTab("#pools/pplns"), "pplns");
  assert.equal(parsePoolTab("#pools/pps?x=1"), "pps");
  assert.equal(parsePoolTab("#pools/solo"), "all");
  assert.equal(parsePoolTab("#pools/real-cost/peryn"), "all");
  for (const tab of ["all", "pps", "pplns"] as const) assert.equal(parsePoolTab(poolTabHref(tab)), tab);
  assert.equal(poolTabHref("all"), "#pools");
  assert.equal(parsePoolCostRoute("#pools/pps"), null);
  assert.equal(parsePoolCostRoute("#pools/real-cost/peryn")?.slug, "peryn");
});
