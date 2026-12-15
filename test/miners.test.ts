import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BENCHES, MINERS, afterFee, ago, benchGaps, commonCard, netOf, ranking, readCardRates, readReleases, runsOn, sortedMiners, speedsOn, testedMiners, versionOf } from "../src/miners.ts";

const LANGS = ["de", "en", "es", "fr", "hi", "id", "it", "ja", "ko", "pt-BR", "ru", "th", "tr", "vi", "zh-Hans", "zh-Hant"];
const KEYS = ["miners", "navMinersShort", "minersTitle"];
const COPY = JSON.parse(readFileSync(new URL("../src/miners-copy.json", import.meta.url), "utf8"));
// The store-policy words web.test.ts keeps out of the shared dictionaries; kept out of the page's own copy too.
const FORBIDDEN = /\b(miner|mining|rig)s?\b/i;

test("the list: unique ids and repositories, fees as stated, lowest fee first in the list's own order", () => {
  assert.equal(new Set(MINERS.map((m) => m.id)).size, MINERS.length);
  const repos = MINERS.flatMap((m) => m.repos.map((r) => r.repo));
  assert.equal(new Set(repos).size, repos.length);
  assert.ok(repos.every((r) => /^[\w.-]+\/[\w.-]+$/.test(r)));
  const fee = Object.fromEntries(MINERS.map((m) => [m.id, m.fee]));
  assert.deepEqual([fee.onezero, fee.pf, fee.srb, fee.wildrig, fee.tbm, fee.krig], [1, 1, 2, 0, 0.5, 3]);
  assert.deepEqual(MINERS.find((m) => m.id === "pf")!.ownPool, { name: "Pearl Fortune", fee: 0 });
  const sorted = sortedMiners();
  assert.deepEqual(sorted.slice(0, 5).map((m) => m.id), ["wildrig", "tbm", "onezero", "pf", "redpearl"]);
  assert.equal(sorted.at(-1)!.id, "krig");
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i - 1].fee <= sorted[i].fee);
});

test("/v1/miners: only well-formed tags; a missing or odd time is null", () => {
  assert.deepEqual(readReleases({ releases: {
    "a/b": { tag: "v1.8.7", at: 1795000000 },
    "c/d": { tag: "3.9.2" },
    "e/f": { tag: "<img>", at: 1 },
    "g/h": { tag: 7 },
    "i/j": { tag: "v1", at: "yesterday" },
  } }), { "a/b": { tag: "v1.8.7", at: 1795000000 }, "c/d": { tag: "3.9.2", at: null }, "i/j": { tag: "v1", at: null } });
  assert.deepEqual(readReleases(null), {});
  assert.deepEqual(readReleases({ releases: "x" }), {});
});

test("versions drop a leading v before a digit; ages read in the page's language", () => {
  assert.deepEqual(["v1.8.7", "3.9.2", "v8.0.1-green", "v100.90", "version-2"].map(versionOf), ["1.8.7", "3.9.2", "8.0.1-green", "100.90", "version-2"]);
  const t = 1_800_000_000;
  assert.equal(ago(t - 4 * 86400, "en", t), "4 days ago");
  assert.equal(ago(t - 86400, "en", t), "yesterday");
  assert.equal(ago(t - 3 * 3600, "en", t), "3 hours ago");
  assert.equal(ago(t - 20, "en", t), "1 minute ago");
  assert.equal(ago(t - 2 * 86400, "zh-Hans", t), "前天");
  assert.equal(ago(t - 5 * 86400, "zh-Hans", t), "5天前");
});

test("same-card tests: after fee against the group's best; every miner tested is on the list", () => {
  const ids = new Set(MINERS.map((m) => m.id));
  assert.ok([...testedMiners()].every((id) => ids.has(id)));
  for (const b of BENCHES) {
    const gaps = benchGaps(b);
    assert.equal(gaps.filter((g) => g === 0).length, 1, b.gpu);
    assert.ok(gaps.every((g) => g <= 0));
  }
  // RTX 4090, 2026-11-11: Pearl Fortune Miner 347.97 at 0% vs OneZeroMiner 349.43 at 1% (345.94).
  const b = BENCHES.find((x) => x.date === "2026-11-11" && x.gpu === "RTX 4090")!;
  assert.equal(netOf(b.runs[1]).toFixed(2), "345.94");
  assert.equal(benchGaps(b)[0], 0);
  assert.equal(benchGaps(b)[1].toFixed(2), "-0.58");
  // RTX 4090, 2026-12-02: about the same hashrate, SRBMiner's 2% against OneZero's 1%.
  const srb = BENCHES.find((x) => x.date === "2026-12-02" && x.gpu === "RTX 4090")!;
  assert.equal(benchGaps(srb)[1].toFixed(2), "-1.08");
});

test("every language has the page's text; the own-pool line keeps both placeholders", () => {
  assert.deepEqual(Object.keys(COPY).sort(), [...LANGS].sort());
  const keys = Object.keys(COPY.en).sort();
  for (const lang of LANGS) {
    const d = JSON.parse(readFileSync(new URL(`../src/i18n/${lang}.json`, import.meta.url), "utf8"));
    for (const k of KEYS) assert.ok(typeof d[k] === "string" && d[k].trim(), `${lang} ${k}`);
    const c = COPY[lang];
    assert.deepEqual(Object.keys(c).sort(), keys, lang);
    for (const k of keys) assert.ok(typeof c[k] === "string" && c[k].trim(), `${lang} ${k}`);
    assert.ok(c.ownPool.includes("{pool}") && c.ownPool.includes("{fee}"), lang);
  }
  for (const lang of ["en", "ru", "vi", "id"]) {
    const d = JSON.parse(readFileSync(new URL(`../src/i18n/${lang}.json`, import.meta.url), "utf8"));
    for (const k of KEYS) assert.doesNotMatch(d[k], FORBIDDEN, `${lang} ${k}`);
    for (const [k, v] of Object.entries(COPY[lang])) assert.doesNotMatch(v as string, FORBIDDEN, `${lang} ${k}`);
  }
});

test("/v1/gpu-hashrate: well-formed cards only; the first visit shows the card the most addresses use", () => {
  const rates = readCardRates({ at: 1795000000, cards: [
    { model: "Tesla T4", machines: 1264, addresses: 2, reported: 40.4, pool: null },
    { model: "RTX 5060 Ti", machines: 414, addresses: 34, reported: 102.5, pool: 102.3 },
    { model: "CMP 50HX", machines: 450, addresses: 31, reported: 87.2, pool: 85.9 },
    { model: "<b>", machines: 9, addresses: 9, reported: 1 },
    { model: "RTX 4090", machines: 0, addresses: 1, reported: 339.6 },
    { model: "RTX 4090 D", machines: 13, addresses: 3, reported: "302" },
    null,
  ] });
  assert.deepEqual(rates, [
    { model: "Tesla T4", machines: 1264, addresses: 2, th: 40.4 },
    { model: "RTX 5060 Ti", machines: 414, addresses: 34, th: 102.5 },
    { model: "CMP 50HX", machines: 450, addresses: 31, th: 87.2 },
  ]);
  assert.equal(commonCard(rates), "RTX 5060 Ti");
  assert.equal(commonCard([]), null);
  assert.deepEqual(readCardRates({ cards: "x" }), []);
  assert.deepEqual(readCardRates(null), []);
});

test("which programs run on a card, and what each leaves after its fee", () => {
  const m = Object.fromEntries(MINERS.map((x) => [x.id, x]));
  assert.ok(runsOn(m.onezero, "Tesla T4") && runsOn(m.srb, "CMP 50HX"));
  assert.ok(runsOn(m.redpearl, "RTX 5060 Ti") && !runsOn(m.redpearl, "RTX 4090"));
  assert.ok(runsOn(m.peak, "RTX 2060 SUPER") && runsOn(m.peak, "RTX 3060 Laptop GPU") && !runsOn(m.peak, "CMP 50HX"));
  assert.ok(!runsOn(m.cutlass, "RTX 2060") && runsOn(m.cutlass, "RTX 3090 Ti"));
  // Not a consumer RTX generation: RTX 6000 Ada, RTX A2000.
  assert.ok(!runsOn(m.peak, "RTX 6000 Ada Generation") && !runsOn(m.peak, "RTX A2000") && runsOn(m.onezero, "RTX A2000"));
  for (const x of MINERS) if (x.series) assert.ok(x.cards && x.series.every((g) => x.cards!.includes(String(g))), x.id);
  assert.equal(afterFee(339.6, 1).toFixed(2), "336.20");
  assert.equal(afterFee(339.6, 0), 339.6);
});

test("speeds on a card come only from our tests: against Pearl Fortune Miner, or through a program tested against it", () => {
  const s = speedsOn("RTX 4090");
  assert.deepEqual([...s.keys()].sort(), ["onezero", "pf", "srb"]);
  assert.equal(s.get("pf"), 1);
  assert.equal(s.get("onezero")!.toFixed(4), (349.43 / 347.97).toFixed(4));
  // SRB through OneZeroMiner, from the 12-02 test that replaced 10-31's.
  assert.equal(s.get("srb")!.toFixed(4), ((349.43 / 347.97) * (354.41 / 354.65)).toFixed(4));
  // A test that never reaches Pearl Fortune Miner gives nothing.
  assert.deepEqual([...speedsOn("RTX 9999", [{ date: "2026-01-01", gpu: "RTX 9999", runs: [
    { miner: "srb", version: "1", th: 1, fee: 1 }, { miner: "onezero", version: "1", th: 1, fee: 1 }] }]).keys()], ["pf"]);
  assert.deepEqual([...speedsOn("RTX 5060 Ti").keys()], ["pf"]);
  // The newest test that links a program wins, even over an older test against Pearl Fortune Miner itself.
  const run = (miner: string, th: number) => ({ miner, version: "1", th, fee: 1 });
  const chain = speedsOn("X", [
    { date: "2025-12-01", gpu: "X", runs: [run("pf", 100), run("srb", 50)] },
    { date: "2026-01-02", gpu: "X", runs: [run("onezero", 100), run("srb", 90)] },
    { date: "2026-01-01", gpu: "X", runs: [run("pf", 100), run("onezero", 100)] },
  ]);
  assert.equal(chain.get("onezero"), 1);
  assert.equal(chain.get("srb"), 0.9);
});

test("a card's ranking holds only measured programs, most left after the fee on the pool each shows first; the rest are untested", () => {
  const { ranked, untested } = ranking("RTX 4090", 339.6);
  // Every tile shows any pool first, so Pearl Fortune Miner ranks by its 1% there.
  assert.deepEqual(ranked.map((x) => [x.miner.id, x.at, x.lines[x.at].net.toFixed(1)]), [["onezero", 0, "337.6"], ["pf", 0, "336.2"], ["srb", 0, "334.0"]]);
  assert.deepEqual(ranked.map((x) => x.gross.toFixed(1)), ["341.0", "339.6", "340.8"]);
  // A program with its own pool has one entry with both pools, any pool first; the rest have any pool only.
  assert.deepEqual(ranked[1].lines.map((l) => [l.pool ?? "any", l.fee, l.net.toFixed(1)]), [["any", 1, "336.2"], ["Pearl Fortune", 0, "339.6"]]);
  assert.deepEqual(ranked[0].lines.map((l) => [l.pool ?? "any", l.fee]), [["any", 1]]);
  // Shown on its own pool, Pearl Fortune Miner ranks by its 0% there; a pick past a program's pools shows its last.
  const own = ranking("RTX 4090", 339.6, { pf: 1, onezero: 5 }).ranked;
  assert.deepEqual(own.map((x) => [x.miner.id, x.at, x.lines[x.at].net.toFixed(1)]), [["pf", 1, "339.6"], ["onezero", 0, "337.6"], ["srb", 0, "334.0"]]);
  const ids = new Set(ranked.map((x) => x.miner.id));
  // Everything else that runs a 4090 is listed once, untested; a 50-series-only program is in neither.
  assert.deepEqual(untested.map((m) => m.id).sort(), MINERS.filter((m) => !ids.has(m.id) && runsOn(m, "RTX 4090")).map((m) => m.id).sort());
  assert.ok(!untested.some((m) => m.id === "redpearl") && untested.length > 0);
  // A card nobody tested: Pearl Fortune Miner alone, at the card's own rate.
  const t4 = ranking("RTX 5060 Ti", 102.5);
  assert.deepEqual(t4.ranked.map((x) => [x.miner.id, x.lines.length]), [["pf", 2]]);
  assert.deepEqual(t4.untested.map((m) => m.id).sort(), MINERS.filter((m) => m.id !== "pf" && runsOn(m, "RTX 5060 Ti")).map((m) => m.id).sort());
});
