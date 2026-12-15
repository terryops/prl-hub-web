import { test, after } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { realCostFeeChange } from "../src/pool-comparison.ts";

// Peryn's PPS+ list fee went from 1% to 2% on 21 Nov 2026. Its Real Cost is only that of addresses paying 2%
// (alerts/src/realfees.js), so until they have 3 days the cell is a dash with a !, why in the bubble — never the
// Founding Miners' figure.
const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom" });
after(() => server.close());
const { PoolComparison } = await server.ssrLoadModule("/src/PoolOverview.tsx");
const { default: PoolCostDetail } = await server.ssrLoadModule("/src/PoolCostDetail.tsx");
const { dictionaries } = await server.ssrLoadModule("/src/i18n/index.ts");

const ts = 1795420800, start = ts - 6 * 86400, end = ts - 86400;
const PERYN = "https://peryn.ai/";
const payout = (scheme: string, fee: number, extra = {}) => ({ scheme, fee, grossPerPH: 10, estimated: scheme !== "PPLNS", solo: false, realFeePercent: null, ...extra });
const waiting = { id: PERYN, name: "Peryn", solo: false, scheme: "PPLNS", pps: false, hashrate: 8e18, trustworthy: true,
  payouts: [payout("PPS+", 2, { foundingClosed: { fee: 0.5 } }), payout("PPLNS", 1, { foundingClosed: { fee: 0, afterFP8Months: 6 } })] };
const measured = { ...waiting, payouts: [payout("PPS+", 2, { realFeePercent: 2.2, realFeeEstimated: true, realFeePeriod: { start, end },
  realFeeTier: "standard", realFeeTiers: { standard: 2.2, founding: 0.6 } }), waiting.payouts[1]] };
const overview = (row: unknown, lang = "zh-Hans") => renderToStaticMarkup(React.createElement(PoolComparison,
  { data: { ts, rows: [row] }, t: (k: string) => dictionaries[lang][k], lang, onUse: () => {} }));

test("Peryn PPS+ without a figure: a dash with a ! explaining the 2% fee; PPLNS, other pools and a figure do not get it", () => {
  assert.equal(realCostFeeChange(waiting as never, waiting.payouts[0] as never), true);
  assert.equal(realCostFeeChange(waiting as never, waiting.payouts[1] as never), false);
  assert.equal(realCostFeeChange(measured as never, measured.payouts[0] as never), false);
  assert.equal(realCostFeeChange({ ...waiting, id: "https://prl.kryptex.network/", name: "Kryptex" } as never, waiting.payouts[0] as never), false);
  assert.equal(realCostFeeChange(waiting as never, { ...waiting.payouts[0], solo: true } as never), false);
  for (const lang of ["zh-Hans", "en"]) {
    const d = dictionaries[lang] as Record<string, string>;
    const html = overview(waiting, lang);
    const tip = `class="pool-cost-note warn" aria-label="${d.poolRealCost}: —"`;
    // PPS+ only, not PPLNS: once per Real Cost cell (the table and the phone cards each have one).
    const cells = html.split('class="pool-metric pool-realFee').length - 1;
    assert.ok(cells >= 1, lang);
    assert.equal(html.split(tip).length - 1, cells, lang);
    // The ! (its bubble, the sentence, opens on hover or tap; checked in the browser).
    assert.ok(html.includes(`${tip} aria-expanded="false"><strong class="missing-value">—</strong><svg class="icon warn-mark"`), lang);
    assert.ok(!/0[.,]6/.test(html.replace(/0[.,]5%|\(0[.,]5 ?%\)/g, "")), lang);
    // Once addresses paying 2% are measured: their figure, and no fee-change note.
    const m = overview(measured, lang);
    assert.match(m, />≈2[.,]2%</);
    assert.ok(!m.includes(tip), lang);
  }
  for (const [lang, d] of Object.entries(dictionaries as Record<string, Record<string, string>>)) {
    const s = d.poolPerynFeeChangeHelp;
    assert.ok(s && s.includes("Peryn") && s.includes("PPS+") && /2 ?%|%2/.test(s) && s.includes("UTC"), lang);
    // Founding members' tier is owner-only and must not be mentioned in the public bubble.
    assert.ok(!/founding|创始|創始|創設|창립|Gründungs|fundador|fondateur|fondatori|основател|ผู้ก่อตั้ง|kurucu|sáng lập|pendiri|संस्थापक|0[.,]5/i.test(s), lang);
    // App-store wording: no "miner" in these languages.
    if (["en", "ru", "vi", "id"].includes(lang)) assert.ok(!/miner|майнер/i.test(s), lang);
  }
});

test("Peryn detail page: the median address's Real Cost and how many addresses, not the PRL-weighted totals", () => {
  const m = { pool: "Peryn", scheme: "PPS+", tier: "standard", netPRL: 981.9, expectedPRL: 1000, start, end, measuredAt: ts, estimated: true,
    sampleCount: 5, activeDays: 1, addresses: 21, medianPercent: 2.19, theoryBasis: "hashrate_chain" };
  const row = { ...measured, realFeeMeasurement: m, payouts: [payout("PPS+", 2, { realFeePercent: 2.19, realFeeEstimated: true,
    realFeePeriod: { start, end }, realFeeTier: "standard", realFeeTiers: { standard: 2.19, founding: 0.6 } }), waiting.payouts[1]] };
  for (const [lang, want] of [["zh-Hans", ["21 个", "各地址真实费用的中位数", "取 21 个地址各自（1 − 实际入账 ÷ 理论收益）的中位数 = 2.19%"]],
    ["en", ["Median of the addresses’ Real Cost".replace("’", "'"), "median of (1 − credited ÷ theoretical income) over 21 addresses = 2.19%"]]] as const) {
    const html = renderToStaticMarkup(React.createElement(PoolCostDetail, { route: { slug: "peryn", scheme: "PPS+", tier: "standard" }, data: { ts, rows: [row] }, lang }))
      .replace(/&#x27;/g, "'");
    for (const w of want) assert.ok(html.includes(w), `${lang}: ${w}`);
    assert.ok(!html.includes("981.9"), lang); // the totals are not the figure
    // Sample days: the days that counted (1), not the window (5).
    assert.match(html, lang === "en" ? /Sample days<\/[^>]+>\s*<[^>]+>1</ : /样本天数<\/[^>]+>\s*<[^>]+>1</, lang);
  }
});
