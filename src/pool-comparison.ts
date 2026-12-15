import type { PoolOverview, PoolPayout } from "./types.ts";

export type PoolSortKey = "name" | "hashrate" | "earnings" | "blocks" | "luck" | "fee" | "realFee" | "orphans" | "lastBlock";
export function realCostPeriods(rows: PoolOverview[]) {
  const periods = new Map<string, { start: number; end: number; names: string[] }>();
  for (const row of rows) {
    for (const payout of poolPayouts(row)) {
      if (payout.realFeePercent == null || !Number.isFinite(payout.realFeePercent)) continue;
      const sample = payout.realFeePeriod ?? (payout.scheme == null || payout.scheme === row.realFeeMeasurement?.scheme ? row.realFeeMeasurement : null);
      if (!sample || !Number.isFinite(sample.start) || !Number.isFinite(sample.end) || sample.start <= 0 || sample.end <= sample.start || sample.end * 1000 > 8.64e15) continue;
      const name = payout.scheme ? `${row.name} (${payout.scheme})` : row.name;
      const key = `${sample.start}:${sample.end}`, period = periods.get(key);
      if (period) { if (!period.names.includes(name)) period.names.push(name); }
      else periods.set(key, { start: sample.start, end: sample.end, names: [name] });
    }
  }
  return [...periods.values()].sort((a, b) => a.start - b.start || a.end - b.end);
}
/** Whether any shown Real Cost is a PPS-family measurement. Those windows end at 00:00 UTC and
 * only move forward after the pool settles the day, so they lag by a few hours each morning. */
export function hasPpsRealCost(rows: PoolOverview[]) {
  return rows.some((row) => poolPayouts(row).some((p) => p.realFeePercent != null && Number.isFinite(p.realFeePercent) &&
    ppsScheme(p.scheme ?? row.realFeeMeasurement?.scheme)));
}
/** 00:00 UTC of the current UTC day, when PPS Real Cost windows end. */
export const ppsWindowEnd = (now = Date.now()) => Math.floor(now / 86400000) * 86400000;
export function relativePoolBlock(ts: number, lang: string, now = Date.now() / 1000): string {
  const seconds = ts - now, magnitude = Math.abs(seconds);
  const unit = magnitude >= 86400 ? "day" : magnitude >= 3600 ? "hour" : magnitude >= 60 ? "minute" : "second";
  const scale = unit === "day" ? 86400 : unit === "hour" ? 3600 : unit === "minute" ? 60 : 1;
  return new Intl.RelativeTimeFormat(lang, { style: "short", numeric: "auto" }).format(Math.round(seconds / scale), unit);
}
export const ppsScheme = (scheme: string | null | undefined) => /^(PPS|FPPS)/i.test(scheme?.trim() || "");
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** The pool's 7-day block luck, when the service has a week of samples for a shared-reward row. */
export function weekLuck(pool: PoolOverview) {
  const week = pool.luck?.["7d"], theory = pool.theoreticalEarningsPerPH;
  if (pool.pps || pool.solo || !week || !finite(week.ratio) || week.ratio < 0 || week.ratio >= 100 ||
      !finite(week.expectedBlocks) || week.expectedBlocks <= 0 || !finite(theory) || theory <= 0) return null;
  return { ratio: week.ratio, expectedBlocks: week.expectedBlocks, estimate: week.ratio * theory };
}
/** 预估收益 per PH·day, gross of fee. With a week of samples: today's theoretical yield × the
 *  pool's 7-day luck — the luck reaches a PPLNS miner, the price is today's difficulty, the one
 *  PPS rows are quoted at. One day of ~20 blocks swings ±20% on luck alone. Otherwise 24h. */
export function estimatedYield(pool: PoolOverview): number | null {
  return weekLuck(pool)?.estimate ?? pool.earningsPerPH;
}
/** A week's sample is the blocks the pool's work should have found, not the ones it got. */
export function yieldTrustworthy(pool: PoolOverview): boolean {
  const week = weekLuck(pool);
  return week ? week.expectedBlocks >= 20 : pool.trustworthy;
}
export function poolPayouts(pool: PoolOverview): PoolPayout[] {
  let payouts: PoolPayout[] = pool.payouts?.length ? pool.payouts : [{
    scheme: pool.scheme, fee: pool.fee, grossPerPH: pool.earningsPerPH,
    realFeePercent: null, estimated: pool.pps || (pool.blocksSample ?? 0) < 20, solo: pool.solo,
  }];
  const week = weekLuck(pool);
  if (!week) return payouts;
  return payouts.map((p) => p.solo || ppsScheme(p.scheme) ? p
    : { ...p, grossPerPH: week.estimate, estimated: week.expectedBlocks < 20, weekly: true });
}
export function verifiedMinerCost(p: PoolPayout) {
  const period = p.realFeePeriod;
  return !p.solo && p.realFeeStatus === "verified" && p.realFeeBasis === "miner_reported_work" &&
    p.realFeeLuckExcluded === true &&
    finite(p.realFeePercent) && p.realFeePercent >= -100 && p.realFeePercent <= 100 &&
    !!period && finite(period.start) && finite(period.end) && period.start > 0 && period.end - period.start >= 21600;
}
export function settlementCost(p: PoolPayout) {
  const o = p.settlementCost;
  if (!o || p.solo || o.basis !== "pool_recorded_work" || o.luckExcluded !== true ||
      o.verified !== true || o.component !== "allocation_deduction" || o.estimated !== false ||
      !finite(o.percent) || o.percent < -100 || o.percent > 100 || !finite(o.start) || !finite(o.end) ||
      o.start <= 0 || o.end <= o.start || o.end * 1000 > 8.64e15) return null;
  return o;
}
/** The percentage the pool keeps from a payout. PPS-family: the measured Real Cost, or the tariff
 *  until one is measured; every PPS pool is quoted at the same network figure, so this is all that
 *  tells them apart. Shared-reward: the fee only — the gross figure is what the pool's blocks paid,
 *  so its luck and lost work are already in it (their Real Cost estimate takes luck out to measure the
 *  rest, and would count that rest twice here). A payout without a scheme follows the row's PPS flag. */
/** The payout's merge-mining bonus when the service sent a sane one; yield and Real Cost leave it out. */
export function mergeBonus(p: PoolPayout): { coin: string; min: number; max: number } | null {
  const b = p.mergeBonus;
  if (!b || typeof b.coin !== "string" || !/^[A-Z0-9]{2,10}$/.test(b.coin)) return null;
  const min = b.minPercent, max = b.maxPercent;
  if (typeof min !== "number" || typeof max !== "number" || !Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < min || max > 100) return null;
  return { coin: b.coin, min, max };
}
/** A real YYYY-MM-DD day as midnight UTC. */
function utcDay(day: unknown): Date | null {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const date = new Date(day + "T00:00:00Z");
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day ? null : date;
}
/** Real Cost against a miner program's own figure (a pool's own app showing more than it receives), when the
 *  service sent a sane one and the payout has a Real Cost of its own. A second line only; sorting keeps the main figure. */
export function minerReport(p: PoolPayout): { miner: string; credited: number; realFeePercent: number } | null {
  const m = p.minerReport;
  if (!m || typeof m.miner !== "string" || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,23}$/.test(m.miner)) return null;
  const { credited, realFeePercent: cost } = m, own = p.realFeePercent;
  if (typeof credited !== "number" || !(credited > 0 && credited <= 1)) return null;
  if (typeof cost !== "number" || !Number.isFinite(cost) || cost < -100 || cost > 100) return null;
  if (typeof own !== "number" || !Number.isFinite(own)) return null;
  return { miner: m.miner, credited, realFeePercent: cost };
}
/** The part of its accepted shares a pool turns into blocks, when the service sent one with a Real Cost figure. */
export function shareYield(p: PoolPayout): number | null {
  const y = p.shareYield, cost = p.realFeePercent;
  if (typeof y !== "number" || !(y > 0 && y < 1)) return null;
  return typeof cost === "number" && Number.isFinite(cost) ? y : null;
}
/** HeroMiners' and PearlHash's Real Cost: canonical blocks against accepted share work over up to 30 days (iOS
 *  RollingPoolCost.validated), when the service sent a sane one that is the figure shown. Block luck stays in, as the 95%
 *  count interval. */
export function rollingRealCost(p: PoolPayout) {
  const o = p.realFeeEstimate, percent = p.realFeePercent, period = p.realFeePeriod;
  const pair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(finite) && v[0] <= v[1];
  const hero = o?.id === "https://pearl.herominers.com/" && o.pool === "HeroMiners" && o.theoryBasis === "accepted_share_rounds";
  const pearlhash = o?.id === "https://pearlhash.xyz/" && o.pool === "PearlHash" && o.theoryBasis === "accepted_share_work" && o.orphans === 0;
  if (!o || (!hero && !pearlhash) || p.solo || ppsScheme(p.scheme) || !finite(percent) || !period ||
      o.sourceVersion !== 2 || o.confidenceMethod !== "poisson_count_only" || o.confidence !== .95 || o.targetDays !== 30 ||
      !Number.isSafeInteger(o.start) || o.start <= 0 || o.start % 86400 || !Number.isSafeInteger(o.end) || o.end % 86400 ||
      o.end - o.start < 5 * 86400 || o.end - o.start > 30 * 86400 || period.start !== o.start || period.end !== o.end ||
      !Number.isSafeInteger(o.poolBlocks) || o.poolBlocks < 100 || o.poolBlocks > 10000 ||
      !Number.isSafeInteger(o.orphans) || o.orphans < 0 || o.orphans > o.poolBlocks || o.blocksSample !== o.poolBlocks - o.orphans ||
      !finite(o.work) || o.work <= 0 || !finite(o.feePercent) || o.feePercent < 0 || o.feePercent > 100 ||
      !finite(o.foundYield) || Math.abs(o.foundYield - o.poolBlocks / o.work) > 1e-9 ||
      !finite(o.ratio) || Math.abs(o.ratio - (1 - o.feePercent / 100) * o.blocksSample / o.work) > 1e-9 ||
      Math.abs(percent - (1 - o.ratio) * 100) > 1e-6 ||
      !pair(o.foundYield95) || o.foundYield95[0] < 0 || o.foundYield95[0] > o.foundYield || o.foundYield95[1] < o.foundYield ||
      !pair(o.cost95) || o.cost95[0] > percent || o.cost95[1] < percent) return null;
  const df = o.displayFactor;
  if (df != null && (!pearlhash || !Number.isSafeInteger(df.since) || df.since <= 0 || df.since % 86400 ||
      df.since > o.end - 5 * 86400 || !finite(df.factor) || !(df.factor > 0 && df.factor <= 1) ||
      df.feePercent !== o.feePercent || !finite(df.percent) ||
      Math.abs(df.percent - (1 - (1 - o.feePercent / 100) * df.factor) * 100) > 1e-6)) return null;
  const validSeg = (seg: typeof o.prior) => !!seg && Number.isSafeInteger(seg.start) && seg.start > 0 && !(seg.start % 86400) &&
    Number.isSafeInteger(seg.end) && !(seg.end % 86400) && seg.end - seg.start >= 5 * 86400 && seg.end - seg.start <= 60 * 86400 &&
    Number.isSafeInteger(seg.poolBlocks) && seg.poolBlocks >= 100 && seg.poolBlocks <= 10000 && seg.orphans === 0 &&
    seg.blocksSample === seg.poolBlocks && finite(seg.work) && seg.work > 0 && finite(seg.factor) && seg.factor > 0 && seg.factor <= 1 &&
    seg.feePercent === o.feePercent && finite(seg.foundYield) && Math.abs(seg.foundYield - seg.poolBlocks / seg.work) <= 1e-9 &&
    finite(seg.ratio) && Math.abs(seg.ratio - (1 - o.feePercent / 100) * seg.blocksSample / seg.work) <= 1e-9 &&
    finite(seg.percent) && Math.abs(seg.percent - (1 - seg.ratio) * 100) <= 1e-6 && pair(seg.foundYield95) && pair(seg.cost95);
  if ((o.prior != null || o.since != null) && (!pearlhash || !df || !validSeg(o.prior) || !validSeg(o.since) ||
      o.prior!.end !== o.since!.start || o.since!.end !== o.end)) return null;
  // PearlHash's days skip the ones its sampling missed (2026-11-17 to 11-20, while delisted): the days observed.
  const observed = o.observedDays;
  if (observed != null && (!pearlhash || !Number.isSafeInteger(observed) || observed < 5 || observed * 86400 > o.end - o.start)) return null;
  return { ...o, days: observed ?? (o.end - o.start) / 86400, lossUnconfirmed: o.foundYield95[1] >= 1 };
}

export type RealCostWarn = "negative" | "closed" | "peryn" | "f2pool";
/** Whether a Real Cost figure carries an orange warning mark: a negative figure (rebate/adjustment skew), PearlHash's
 *  closed client protocol, Peryn's PPS+ private rebate tiers + limited address-page history, or F2Pool's closed accounts. */
export function realCostWarn(pool: Pick<PoolOverview, "id" | "name" | "solo">, p: PoolPayout): RealCostWarn | null {
  if (pool.solo || p.solo || !finite(p.realFeePercent)) return null;
  if (p.realFeePercent < 0) return "negative";
  if (pool.id === "https://pearlhash.xyz/" || pool.name === "PearlHash") return "closed";
  if ((pool.id === "https://peryn.ai/" || pool.name === "Peryn") && ppsScheme(p.scheme)) return "peryn";
  if (pool.id === "https://www.f2pool.com/" || pool.name === "F2Pool") return "f2pool";
  return null;
}
/** Diagnostic block output only; never a Real Cost or a ranking input. */
export function rollingOutputObservation(p: PoolPayout) {
  const o = p.outputObservation;
  const pair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(finite) && v[0] <= v[1];
  if (!o || o.id !== "https://pearl.herominers.com/" || o.pool !== "HeroMiners" ||
      o.theoryBasis !== "accepted_share_rounds" || o.sourceVersion !== 2 || o.confidenceMethod !== "poisson_count_only" || o.luckExcluded !== false ||
      o.confidence !== .95 || o.targetDays !== 30 || p.solo || ppsScheme(p.scheme) ||
      !Number.isSafeInteger(o.start) || o.start <= 0 || o.start % 86400 || !Number.isSafeInteger(o.end) || o.end % 86400 ||
      o.end - o.start < 5 * 86400 || o.end - o.start > 30 * 86400 || o.end * 1000 > 8.64e15 ||
      !finite(o.measuredAt) || o.measuredAt < o.end || !Number.isSafeInteger(o.poolBlocks) || o.poolBlocks < 100 || o.poolBlocks > 3000 ||
      !Number.isSafeInteger(o.orphans) || o.orphans < 0 || o.orphans > o.poolBlocks ||
      o.blocksSample !== o.poolBlocks - o.orphans || !finite(o.work) || o.work <= 0 ||
      !finite(o.foundYield) || Math.abs(o.foundYield - o.poolBlocks / o.work) > 1e-9 ||
      !pair(o.foundYield95) || o.foundYield95[0] < 0 || o.foundYield95[0] > o.foundYield || o.foundYield95[1] < o.foundYield) return null;
  return { ...o, days: (o.end - o.start) / 86400 };
}
/** The day a held-back Real Cost is published by, as a UTC date, when the service sent a real one and no figure. */
/** Real Cost per fee tier (Peryn's PPS+): the tier shown first, then the other; null without both fields. */
export function realFeeTiers(p: PoolPayout): { tier: "founding" | "standard"; percent: number | null; shown: boolean }[] | null {
  const shown = p.realFeeTier, all = p.realFeeTiers;
  if ((shown !== "founding" && shown !== "standard") || !all || typeof all !== "object" || p.realFeePercent == null) return null;
  const value = (x: unknown) => typeof x === "number" && Number.isFinite(x) ? x : null;
  return (shown === "founding" ? ["founding", "standard"] as const : ["standard", "founding"] as const)
    .map((tier) => ({ tier, percent: value(all[tier]), shown: tier === shown }));
}
export function realFeePending(p: PoolPayout): Date | null {
  return p.realFeePercent != null ? null : utcDay(p.realFeePending);
}
/** The blocks a PPLNS / PROP Real Cost needs the week's work to be worth before the service estimates it (its
 *  MIN_PPLNS_BLOCKS in alerts/src/pplns.js): luck over N blocks swings about ±1/√N. */
export const REAL_COST_MIN_BLOCKS = 100;
/** Why a PPLNS / PROP Real Cost is "—" when the week is the reason: the blocks the pool's hashrate was worth over its
 *  7-day luck window, for the ⓘ beside the dash. Null with a figure, a held-back date, or a week big enough. */
export function realCostFewBlocks(pool: PoolOverview, p: PoolPayout): number | null {
  const name = p.scheme?.trim().toUpperCase() || "";
  if (pool.solo || p.solo || (name !== "PPLNS" && name !== "PROP") || finite(p.realFeePercent) || realFeePending(p)) return null;
  const blocks = pool.luck?.["7d"]?.expectedBlocks;
  return finite(blocks) && blocks > 0 && blocks < REAL_COST_MIN_BLOCKS ? blocks : null;
}
/** Pools whose PPLNS / PROP Real Cost reaches back up to 30 days when the week is worth too few blocks (the `span` of
 *  their source in alerts/src/pplns.js): Jetski and Pearlhash.io. Their ⓘ beside the dash says the window grows. */
const LONG_SPAN_POOLS = ["https://pearl.jetskipool.ai/", "https://pearlhash.io/"];
export const realCostLongSpan = (pool: PoolOverview): boolean => LONG_SPAN_POOLS.includes(pool.id);
/** HeroMiners PPS+ (alerts/src/heropps.js) and Pearlhash.io PPS (alerts/src/pearlhashpps.js) without a figure yet:
 *  both sample 2..5 complete UTC days, so the first days show a dash with an ⓘ. */
const COLLECTING_PPS_POOLS = ["https://pearl.herominers.com/", "https://pearlhash.io/"];
export function realCostCollecting(pool: PoolOverview, p: PoolPayout): boolean {
  return COLLECTING_PPS_POOLS.includes(pool.id) && !pool.solo && !p.solo && /^PPS/i.test(p.scheme?.trim() || "") &&
    !finite(p.realFeePercent) && !realFeePending(p);
}
/** Peryn's PPS+ without a figure: from 21 Nov 2026 its list fee is 2%, and the Real Cost is only that of addresses paying
 *  2% (alerts/src/realfees.js; Founding Miners' 0.5% never stands in), so the dash gets a ! saying why. */
export function realCostFeeChange(pool: PoolOverview, p: PoolPayout): boolean {
  return (pool.id === "https://peryn.ai/" || pool.name === "Peryn") && !pool.solo && !p.solo && /^PPS/i.test(p.scheme?.trim() || "") &&
    !finite(p.realFeePercent) && !realFeePending(p);
}
/** "1–2%", "1–2 %", "%1–2": one percent sign, where the language puts it; one figure when both ends match. */
export function percentRange(min: number, max: number, lang: string): string {
  const percent = new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 1 });
  if (min === max) return percent.format(min / 100);
  const plain = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
  return percent.formatToParts(max / 100)[0]?.type === "percentSign"
    ? `${percent.format(min / 100)}–${plain.format(max)}`
    : `${plain.format(min)}–${percent.format(max / 100)}`;
}
export function payoutCost(p: PoolPayout, pool?: PoolOverview): number | null {
  const pps = p.scheme?.trim() ? ppsScheme(p.scheme) : !!pool?.pps;
  const cost = pps && finite(p.realFeePercent) && p.realFeePercent >= 0 ? p.realFeePercent : p.fee;
  return finite(cost) ? cost : null;
}
/** 预估收益 a miner keeps, PRL per PH·day: the gross figure less `payoutCost`. Unknown when the
 *  gross figure or the cost is missing, or for SOLO. */
export function netPerPH(p: PoolPayout, pool?: PoolOverview): number | null {
  const cost = payoutCost(p, pool);
  return p.solo || pool?.solo || !finite(p.grossPerPH) || cost == null ? null : p.grossPerPH * (1 - cost / 100);
}
/** A row's best take-home yield across its payout schemes, for sorting. */
export function netYield(pool: PoolOverview): number | null {
  const values = poolPayouts(pool).map((p) => netPerPH(p, pool)).filter(finite);
  return values.length ? Math.max(...values) : null;
}
/** The green mark: the highest take-home yield among trustworthy shared-reward payouts. PPS
 *  (a network figure) and SOLO (a lottery) are never ranked. */
export const rankedYield = (pool: PoolOverview, p: PoolPayout) =>
  yieldTrustworthy(pool) && !pool.pps && !pool.solo && !p.solo && !ppsScheme(p.scheme) ? netPerPH(p, pool) : null;
/** The green mark on a tab. "all" and "pplns": as rankedYield, and on "pplns" only among payouts with a measured Real Cost,
 *  which the tab lists first, so the mark never sits on a row below them. "pps": the highest take-home among PPS payouts with a
 *  measured Real Cost — every PPS pool pays at the same network figure, so on their own tab they compare fairly. */
export function tabRankedYield(pool: PoolOverview, p: PoolPayout, tab: PoolTab): number | null {
  if (tab === "all") return rankedYield(pool, p);
  if (!finite(p.realFeePercent)) return null;
  if (tab === "pplns") return rankedYield(pool, p);
  const pps = p.scheme?.trim() ? ppsScheme(p.scheme) : !!pool.pps;
  return !pool.solo && !p.solo && pps && p.realFeePercent >= 0 ? netPerPH(p, pool) : null;
}
export function bestYield(rows: PoolOverview[], tab: PoolTab = "all"): number | null {
  const values = rows.flatMap((r) => poolPayouts(r).map((p) => tabRankedYield(r, p, tab))).filter(finite);
  return values.length ? Math.max(...values) : null;
}
/** Top take-home marks for a tab: on "all", both the top measured PPS payout and the top trustworthy
 *  PPLNS / PROP payout get the green mark so the two families don't hide each other. */
export function tabBestMarks(rows: PoolOverview[], tab: PoolTab = "all") {
  return {
    pps: tab === "pplns" ? null : bestYield(rows, "pps"),
    pplns: tab === "pps" ? null : bestYield(rows, tab),
  };
}
export function isBestYield(pool: PoolOverview, p: PoolPayout, marks: { pps: number | null; pplns: number | null }, tab: PoolTab = "all"): boolean {
  return (marks.pps != null && tabRankedYield(pool, p, "pps") === marks.pps) ||
    (marks.pplns != null && tabRankedYield(pool, p, tab === "pps" ? "pplns" : tab) === marks.pplns);
}
/** The share of a pool's blocks over the last week that were orphaned, in percent, or null when no
 *  source has it: the pool's own block list or the orphans an explorer's node saw (`source`). */
export function orphanRate(pool: PoolOverview) {
  const o = pool.orphans;
  if (!o || !Number.isSafeInteger(o.blocks) || o.blocks <= 0 || !Number.isSafeInteger(o.orphans) || o.orphans < 0 ||
      o.orphans > o.blocks || !finite(o.start) || !finite(o.end) || o.end <= o.start) return null;
  return { percent: o.orphans / o.blocks * 100, orphans: o.orphans, blocks: o.blocks, start: o.start, end: o.end,
    source: o.source === "chain" ? "chain" as const : "pool" as const };
}
/** iOS RealFeeBreakdown: what a PPLNS / PROP Real Cost is made of, for the ⓘ beside it — the fee, the same-window
 *  multiplicative orphan cost `(1 − fee) × orphanRate`, and the rest (lost work and measurement error). Prefers the
 *  server's exact same-window `realFeeBreakdown` when present; otherwise falls back to multiplicative `row.orphans`. */
export function realCostParts(pool: PoolOverview, p: PoolPayout) {
  const pps = p.scheme?.trim() ? ppsScheme(p.scheme) : !!pool.pps;
  if (pps || pool.solo || p.solo || !finite(p.realFeePercent) || !finite(p.fee)) return null;
  const round = (x: number) => { const r = Math.round(x * 100) / 100; return r === 0 ? 0 : r; };
  const b = p.realFeeBreakdown;
  if (b && finite(b.feePercent) && finite(b.orphanPercent) && finite(b.otherPercent) && finite(b.totalPercent) &&
      Number.isSafeInteger(b.blocks) && b.blocks > 0 && Number.isSafeInteger(b.orphans) && b.orphans >= 0 && b.orphans <= b.blocks) {
    const fee = round(b.feePercent), total = round(b.totalPercent), orphanPct = round(b.orphanPercent);
    return { fee, orphans: { percent: orphanPct, orphans: b.orphans, blocks: b.blocks }, other: round(total - fee - orphanPct), total };
  }
  const o = orphanRate(pool), total = round(p.realFeePercent), fee = round(p.fee);
  const orphans = o ? { percent: round((1 - fee / 100) * o.percent), orphans: o.orphans, blocks: o.blocks } : null;
  return { fee, orphans, other: round(total - fee - (orphans?.percent ?? 0)), total };
}
/** The payout families the scheme guide explains. PPS+ and FPPS are PPS variants. */
export const schemeFamilies = ["PPS", "PROP", "PPLNS", "SOLO"] as const;
export type SchemeFamily = typeof schemeFamilies[number];
export function schemeFamily(scheme: string | null | undefined, solo = false): SchemeFamily | null {
  const name = scheme?.trim().toUpperCase() || "";
  if (solo || name === "SOLO") return "SOLO";
  if (ppsScheme(name)) return "PPS";
  return name === "PROP" || name === "PPLNS" ? name : null;
}
/** The pools on the page under each family, largest first, with the scheme each one names (a pool
 *  with two contracts, like Pearl Fortune's PPS and PPLNS, is under both). Unnamed schemes are left out. */
export function poolsByScheme(rows: PoolOverview[]) {
  const out = Object.fromEntries(schemeFamilies.map((f) => [f, [] as { pool: PoolOverview; scheme: string }[]])) as
    Record<SchemeFamily, { pool: PoolOverview; scheme: string }[]>;
  const size = (r: PoolOverview) => finite(r.hashrate) ? r.hashrate : -1;
  for (const pool of [...rows].sort((a, b) => size(b) - size(a) || a.name.localeCompare(b.name))) {
    const seen = new Set<SchemeFamily>();
    for (const p of poolPayouts(pool)) {
      const family = schemeFamily(p.scheme, pool.solo || p.solo);
      if (!family || seen.has(family)) continue;
      seen.add(family);
      out[family].push({ pool, scheme: p.scheme?.trim().toUpperCase() || family });
    }
  }
  return out;
}
/** The pool page's tabs: every pool, then one per kind of payout — PPS (steady income) and PPLNS / PROP (moves with luck). */
export const poolTabs = ["all", "pps", "pplns"] as const;
export type PoolTab = typeof poolTabs[number];
/** The tab a payout is listed on besides "all": PPS, PPS+ and FPPS on "pps", PPLNS and PROP on "pplns"; SOLO and unnamed
 *  schemes on neither. A payout without a scheme takes its row's, and with none at all the row's PPS flag. */
export function payoutTab(pool: PoolOverview, p: PoolPayout): Exclude<PoolTab, "all"> | null {
  const named = p.scheme?.trim() ? p.scheme : pool.scheme;
  const family = schemeFamily(named, pool.solo || !!p.solo);
  if (family === "PPS") return "pps";
  if (family === "PPLNS" || family === "PROP") return "pplns";
  return family == null && !named?.trim() && pool.pps && !pool.solo && !p.solo ? "pps" : null;
}
/** A tab's rows. "all" is one row per pool. A scheme tab lists each payout of its kind as a row of its own, so a pool with two
 *  (Peryn, Pearl Fortune) shows only the one the tab is about, with that payout's scheme, fee and PPS flag; hashrate, luck and
 *  orphans stay the pool's. */
export function tabRows(rows: PoolOverview[], tab: PoolTab): PoolOverview[] {
  if (tab === "all") return rows;
  return rows.flatMap((pool) => pool.payouts?.length
    ? pool.payouts.filter((p) => payoutTab(pool, p) === tab)
      .map((p) => ({ ...pool, payouts: [p], scheme: p.scheme ?? pool.scheme, fee: p.fee, pps: tab === "pps" }))
    : poolPayouts(pool).some((p) => payoutTab(pool, p) === tab) ? [pool] : []);
}
/** A row's key: a pool's id, and on a scheme tab its scheme too. */
export const poolRowKey = (pool: PoolOverview) => `${pool.id}|${pool.scheme ?? ""}`;
/** Whether a row has a measured Real Cost: a scheme tab lists those first. */
export const measuredCost = (pool: PoolOverview) => poolPayouts(pool).some((p) => finite(p.realFeePercent));
/** The order a tab opens in: every pool by hashrate; a scheme tab by Real Cost, lowest first. */
export const defaultTabSort = (tab: PoolTab): { key: PoolSortKey; ascending: boolean } =>
  tab === "all" ? { key: "hashrate", ascending: false } : { key: "realFee", ascending: true };
/** The columns a tab sorts and shows, in order. PPS leaves out what the pool carries for you (its blocks, orphans, last block);
 *  PPLNS / PROP swaps the day's blocks for the 7-day luck its yield is estimated over. */
export function tabColumns(tab: PoolTab): (PoolSortKey | "trend")[] {
  if (tab === "pps") return ["name", "hashrate", "trend", "earnings", "fee", "realFee"];
  if (tab === "pplns") return ["name", "hashrate", "trend", "earnings", "luck", "fee", "realFee", "orphans", "lastBlock"];
  return ["name", "hashrate", "trend", "earnings", "blocks", "fee", "realFee", "orphans", "lastBlock"];
}
/** sortPools. On a scheme tab sorted by yield or Real Cost, rows without a measured Real Cost come after the rest: their take-home
 *  is the list fee's, not a measured one (skypool's 1% would otherwise top PPS). By Real Cost they have nothing to order them, so
 *  the largest pool comes first among them, not the first name. */
export function sortTabRows(rows: PoolOverview[], tab: PoolTab, key: PoolSortKey, ascending: boolean): PoolOverview[] {
  const sorted = sortPools(rows, key, ascending);
  if (tab === "all" || (key !== "earnings" && key !== "realFee")) return sorted;
  const rest = sorted.filter((r) => !measuredCost(r));
  return [...sorted.filter(measuredCost), ...(key === "realFee" ? sortPools(rest, "hashrate", false) : rest)];
}
/** The lowest and highest list fee on a scheme tab, for the card's comparison. */
export function listedFeeRange(rows: PoolOverview[], tab: Exclude<PoolTab, "all">) {
  const fees = tabRows(rows, tab).flatMap((pool) => poolPayouts(pool).map((p) => p.fee)).filter(finite).filter((f) => f >= 0 && f <= 100);
  return fees.length ? { min: Math.min(...fees), max: Math.max(...fees) } : null;
}
/** The 7-day luck column: the blocks the pool found against those its hashrate should have, the window its yield is estimated over. */
export function weekLuckBlocks(pool: PoolOverview) {
  const week = weekLuck(pool), blocks = pool.luck?.["7d"]?.blocks;
  return week && Number.isSafeInteger(blocks) && blocks! >= 0 ? { ratio: week.ratio, blocks: blocks!, expected: week.expectedBlocks } : null;
}
const OWN_API_POOLS = ["Kryptex", "HeroMiners", "Pearl Fortune"];
/** True when this snapshot could not read the pool's own API, so the row shows other sources' figures. */
export const ownApiMissing = (r: Pick<PoolOverview, "name" | "solo" | "feeFromPoolAPI">, partial: boolean | undefined) =>
  !!partial && !r.solo && OWN_API_POOLS.includes(r.name) && !r.feeFromPoolAPI;
export function sortPools(rows: PoolOverview[], key: PoolSortKey, ascending: boolean): PoolOverview[] {
  const value = (p: PoolOverview) => ({
    hashrate: p.hashrate, earnings: p.solo ? null : netYield(p), blocks: p.blocksPerDay, luck: weekLuck(p)?.ratio,
    fee: p.fee, realFee: poolPayouts(p).find((c) => c.realFeePercent != null && Number.isFinite(c.realFeePercent))?.realFeePercent,
    orphans: orphanRate(p)?.percent, lastBlock: p.lastBlockTime,
  })[key as Exclude<PoolSortKey, "name">];
  return [...rows].sort((a, b) => {
    const tie = a.name.localeCompare(b.name);
    if (key === "name") return ascending ? tie : -tie;
    const av = value(a), bv = value(b);
    if (av == null || !Number.isFinite(av)) return bv == null || !Number.isFinite(bv) ? tie : 1;
    if (bv == null || !Number.isFinite(bv)) return -1;
    return av === bv ? tie : ascending ? av - bv : bv - av;
  });
}

export function poolSparkline(points: NonNullable<PoolOverview["history"]>) {
  const ordered = points.filter((p) => Number.isFinite(p.ts)).sort((a, b) => a.ts - b.ts);
  const valid = ordered.filter((p) => p.hashrate != null && Number.isFinite(p.hashrate) && p.hashrate >= 0);
  if (valid.length < 2 || ordered.at(-1)!.ts <= ordered[0].ts) return null;
  const low = Math.min(...valid.map((p) => p.hashrate!)), high = Math.max(...valid.map((p) => p.hashrate!));
  const span = ordered.at(-1)!.ts - ordered[0].ts, range = Math.max(high - low, high * .02, 1);
  let connected = false, path = "", end: [number, number] | null = null;
  for (const point of ordered) {
    if (point.hashrate == null || !Number.isFinite(point.hashrate) || point.hashrate < 0) { connected = false; end = null; continue; }
    const x = 2 + 136 * (point.ts - ordered[0].ts) / span;
    const y = high === low ? 20 : 3 + 34 * (1 - (point.hashrate - low) / range);
    path += `${connected ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)} `;
    connected = true; end = [x, y];
  }
  return { path, end };
}
