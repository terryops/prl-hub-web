import { test, after } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { realCostCollecting } from "../src/pool-comparison.ts";
import { costStory } from "../src/real-cost-content.ts";

// HeroMiners' new pool moving from PROP to PPS+ (alerts/src/heropps.js): what the pages show before, during the first
// five days, and once the figure is in.
const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom" });
after(() => server.close());
const { PoolComparison } = await server.ssrLoadModule("/src/PoolOverview.tsx");
const { default: PoolCostDetail } = await server.ssrLoadModule("/src/PoolCostDetail.tsx");
const { dictionaries } = await server.ssrLoadModule("/src/i18n/index.ts");

const DAY = 86400, end = 1795651200, start = end - 5 * DAY, ts = end + 6 * 3600;
const HERO = "https://pearl.herominers.com/";
const prop = { id: HERO, name: "HeroMiners", solo: false, scheme: "PROP", pps: false, hashrate: 4e18, trustworthy: true,
  payouts: [{ scheme: "PROP", fee: 1, grossPerPH: 10, estimated: false, solo: false, realFeePercent: null }] };
const collecting = { ...prop, scheme: "PPS+", pps: true,
  payouts: [{ scheme: "PPS+", fee: 1, grossPerPH: 10, estimated: false, solo: false, realFeePercent: null }] };
const measurement = { pool: "HeroMiners", scheme: "PPS+", netPRL: 98.9, expectedPRL: 100, start, end, measuredAt: ts, estimated: true,
  sampleCount: 5, activeDays: 5, addresses: 3, rounds: 96, theoryBasis: "hashrate_chain" };
const measured = { ...collecting, realFeeMeasurement: measurement,
  payouts: [{ ...collecting.payouts[0], realFeePercent: 1.1, realFeeEstimated: true, realFeePeriod: { start, end } }] };
const overview = (row: unknown, lang = "zh-Hans") => renderToStaticMarkup(React.createElement(PoolComparison,
  { data: { ts, rows: [row] }, t: (k: string) => dictionaries[lang][k], lang, onUse: () => {} }));
const detail = (row: unknown, scheme: string | null = null) => renderToStaticMarkup(React.createElement(PoolCostDetail,
  { route: { slug: "herominers", scheme, tier: null }, data: { ts, rows: [row] }, lang: "zh-Hans" }));
const tabs = (html: string) => [...html.matchAll(/<a href="#pools\/real-cost\/herominers\?scheme=([^"]+)"/g)].map((m) => decodeURIComponent(m[1]));

test("the dash while HeroMiners' first PPS+ days are collected carries an ⓘ; PROP and a figure do not", () => {
  assert.equal(realCostCollecting(collecting as never, collecting.payouts[0] as never), true);
  assert.equal(realCostCollecting(prop as never, prop.payouts[0] as never), false);
  assert.equal(realCostCollecting(measured as never, measured.payouts[0] as never), false);
  assert.equal(realCostCollecting({ ...collecting, id: "https://prl.kryptex.network/" } as never, collecting.payouts[0] as never), false);
  assert.equal(realCostCollecting(collecting as never, { ...collecting.payouts[0], solo: true } as never), false);
  // The ⓘ button beside the dash (its bubble, the help sentence, opens on hover or tap).
  const tip = `class="pool-cost-note" aria-label="${dictionaries["zh-Hans"].poolRealCost}: —"`;
  assert.ok(overview(collecting).includes(tip));
  assert.ok(!overview(prop).includes(tip));
  assert.ok(!overview(measured).includes(tip));
  assert.match(overview(measured), />≈1\.1%</);
  for (const [lang, d] of Object.entries(dictionaries as Record<string, Record<string, string>>)) {
    assert.ok(d.poolRealCostCollectingHelp?.includes("{pool}") && d.poolRealCostCollectingHelp.includes("PPS+"), lang);
    assert.ok(d.poolRealCostCollectingPpsHelp?.includes("{pool}") && d.poolRealCostCollectingPpsHelp.includes("PPS"), lang);
    assert.ok(d.poolPearlhashIONote?.includes("Pearlhash.io"), lang);
  }
  const phio = { ...collecting, id: "https://pearlhash.io/", name: "Pearlhash.io", scheme: "PPS",
    payouts: [{ ...collecting.payouts[0], scheme: "PPS" }, { ...prop.payouts[0], scheme: "PPLNS" }] };
  assert.equal(realCostCollecting(phio as never, phio.payouts[0] as never), true);
  assert.equal(realCostCollecting(phio as never, phio.payouts[1] as never), false);
  // Blue ? note sits beside Pearlhash.io's name, not other pools'.
  assert.ok(overview(phio).includes('class="info-tip accent" aria-label="Pearlhash.io"'));
  assert.ok(!overview(collecting).includes('class="info-tip accent"'));
});

test("detail page: the PPS+ tab appears only once HeroMiners pays PPS+, first, with the PROP record kept", () => {
  assert.deepEqual(tabs(detail(prop)), []); // one scheme: no switch
  assert.ok(!detail(prop, "PPS+").includes(costStory("herominers", "PPS+", "zh")!.summary));
  const html = detail(measured);
  assert.deepEqual(tabs(html), ["PPS+", "PROP"]);
  assert.ok(html.includes(costStory("herominers", "PPS+", "zh")!.summary));
  // The figure is the measurement's: credited against theory over the five days.
  assert.ok(html.includes("1 − 98.9 ÷ 100 = 1.10%"), html.slice(0, 400));
  // Without the live data every page stays reachable.
  assert.deepEqual(tabs(renderToStaticMarkup(React.createElement(PoolCostDetail, { route: { slug: "herominers", scheme: null, tier: null }, data: undefined, lang: "zh-Hans" }))), ["PROP", "PPS+"]);
});
