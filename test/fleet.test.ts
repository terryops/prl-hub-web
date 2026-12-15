import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calculatorDefaults } from "../src/calculator.ts";
import { fleetDefaults, fleet, gpuEconomics, deviceWatts, defaultDeviceWatts, refreshHashrates, syncedMonitors, syncDevices, projection, effectiveGrowth, normalizeDevice, normalizeFleet, normalizeGroups, moveToGroup, setGroupAmounts, groupElectricity, groupFeeUSD, type EconomicsContext } from "../src/fleet.ts";
import { configOf, defaults, normalizeConfig, mergeConfig } from "../src/store.ts";
import type { Device, DeviceGroup, Monitor, Stats, Network } from "../src/types.ts";
// Fixed figures, so the fleet math below doesn't move whenever src/gpus.json is revised.
const catalog = [{ name: "RTX 4090", th: 250, watts: 450, price: 1600, rentDefault: 60 }];
const gpu = catalog.find((g: { name: string }) => g.name === "RTX 4090");
const ctx = (): EconomicsContext => ({ input: { ...calculatorDefaults(), fee: 0 }, settings: fleetDefaults(), price: 2, unit: .01, networkHash: 1e15, code: "CNY", rate: 10, rates: { CNY: 10, JPY: 100 } });
const device = (id: string, patch: Partial<Device> = {}): Device => ({ id, updated: 1, name: id, gpu: gpu.name, count: 1, rented: false, hoursPerDay: 24, ...patch });
const addr = "prl1" + "a".repeat(38);
const monitor = (id = "watch", patch: Partial<Monitor> = {}): Monitor => ({ id, updated: 1, pool: "AlphaPool", addr, label: id, alert: false, after: 600, ...patch });
const stats = (names: string[] = ["rig"], hash = 500e12): Stats => ({ ok: true, windows: ["live", "day"], rates: { day: hash }, pending: 0, paid: 0, pendingKind: "pending", partial: false, workers: names.map((name) => ({ name, online: true, last: null, rates: { live: 1e12, day: hash } })) });
const close = (v: number | null, expected: number) => assert.ok(v != null && Math.abs(v - expected) < 1e-8, `${v} != ${expected}`);

test("A6: owned and all-inclusive rented fleet duty, quantity, cabinet and costs are independently calculated", () => {
  const r = fleet([device("owned", { count: 2, hoursPerDay: 12 }), device("rent", { rented: true, hoursPerDay: 6, rentDaily: 80, rentCurrency: "CNY" })], catalog, ctx(), 0);
  assert.equal(r.count, 2); assert.equal(r.cards, 3); assert.equal(r.owned, 2); assert.equal(r.rented, 1);
  assert.equal(r.hash, 750); assert.equal(r.watts, 900); assert.equal(r.hardware, 3200);
  close(r.prl, 3.125); close(r.rev, 6.25); close(r.power, 1.08); close(r.rent, 2); close(r.net, 3.17); close(r.net30, 95.1);
  const c = ctx(); c.input.rentCoversPower = false;
  close(fleet([device("r", { rented: true })], catalog, c, 0).power, 0);
});
test("A6: synced rigs floor power at one chip, scale larger rigs, and estimate unknown chips", () => {
  const c = ctx();
  close(deviceWatts(device("small", { customPearl: 80 }), c, gpu), 450);
  const rig = fleet([device("large", { customPearl: 2000 })], catalog, c, 0);
  assert.equal(rig.watts, 3600); assert.equal(rig.hardware, 12800); close(rig.power, 8.64);
  const unset = device("unset", { gpu: "", customPearl: 100 });
  close(deviceWatts(unset, c), 180); close(fleet([unset], catalog, c, 0).hardware, 0);
  c.settings.syncWPerTH = 0; close(deviceWatts(unset, c), 0);
});
test("A6: self dilution affects fleet only; absent market values stay null; deleted devices do not contribute", () => {
  const c = ctx(); c.settings.selfDilution = true;
  const r = fleet([device("a"), device("gone", { deleted: true })], catalog, c, 0);
  close(r.dilution, .8); close(r.prl, 2); close(gpuEconomics(gpu, c, 0).daily, 2.5);
  c.price = null; assert.equal(fleet([device("a")], catalog, c, 0).net, null);
  c.unit = null; assert.equal(fleet([device("a")], catalog, c, 0).prl, null);
});
test("A6: rent currency survives a different secondary currency and unavailable-rate fallback", () => {
  const c = ctx(); c.settings.rents[gpu.name] = { daily: 400, currency: "JPY", fx: 100 };
  close(fleet([device("r", { rented: true })], catalog, c, 0).rent, 4);
  close(fleet([device("r", { rented: true, rentDaily: 40, rentCurrency: "HKD", rentFX: 8 })], catalog, c, 0).rent, 5);
  c.settings.fxManual = true; c.rate = 20;
  close(fleet([device("r", { rented: true, rentDaily: 80, rentCurrency: "CNY" })], catalog, c, 0).rent, 4);
});
test("A6: GPU rent ROI and break-even price/hash match hand calculation with and without power", () => {
  const c = ctx(); c.settings.rents[gpu.name] = { daily: 30, currency: "CNY" };
  const e = gpuEconomics(gpu, c, 0);
  close(e.rev, 5); close(e.ownNet, 3.92); close(e.rentNet, 2); close(e.roi, 200 / 3);
  close(e.breakEvenPrice, 1.2); close(e.breakEvenNetwork, 1e15 * 5 / 3); close(e.breakEvenRent, 5 / 24);
  c.input.rentCoversPower = false;
  const withPower = gpuEconomics(gpu, c, 0);
  close(withPower.rentNet, .92); close(withPower.breakEvenRent, 3.92 / 24); close(withPower.breakEvenPrice, 4.08 / 2.5);
});
test("A6: thirty/ninety day projections match independent daily summation and native growth bounds", () => {
  for (const growth of [-20, 0, 200]) for (const days of [30, 90]) {
    let expected = 0; for (let day = 0; day < days; day++) expected += 5 * (1 + growth / 100) ** (-day / 30) - 2;
    close(projection(5, 2, growth, days), expected);
  }
  const c = ctx(), n = { difficulty: 2, difficulty7d: 1.5 } as Network;
  assert.equal(effectiveGrowth(c.settings, c.input, n), 200);
  // difficulty7d is the 7-day mean: 41.58M against 45.92M now starts near 37.24M, so +23.3% a week, ×30/7.
  close(effectiveGrowth(c.settings, c.input, { difficulty: 45.92e6, difficulty7d: 41.58e6 } as Network), (45.92 / 37.24 - 1) * 30 / 7 * 100);
  // Prefer the measured sample from seven days ago over 2 × mean − now.
  const ts = 1_800_000_000;
  const measured = [{ height: 1, ts: ts - 7 * 86400, difficulty: 37.5e6, hashrate: null, blockTime: null }];
  close(effectiveGrowth(c.settings, c.input, { ts, difficulty: 45.92e6, difficulty7d: 41.58e6 } as Network, measured), (45.92 / 37.5 - 1) * 30 / 7 * 100);
  close(effectiveGrowth(c.settings, c.input, { ts, difficulty: 45.92e6, difficulty7d: null } as Network, measured), (45.92 / 37.5 - 1) * 30 / 7 * 100);
  // At twice the mean or more there is no steady-trend start: still the cap, not the manual growth.
  c.input.growth = 5;
  assert.equal(effectiveGrowth(c.settings, c.input, { difficulty: 2, difficulty7d: 1 } as Network), 200);
  assert.equal(effectiveGrowth(c.settings, c.input, { difficulty: 2, difficulty7d: null } as Network), 5);
  c.settings.growthMode = "manual"; c.input.growth = -20;
  assert.equal(effectiveGrowth(c.settings, c.input, n), -20);
});
test("A6: syncing retains manual devices and edited name/GPU/count/hours/rent by stable key", () => {
  const first = syncDevices([device("manual")], [{ monitor: monitor(), stats: stats() }]);
  const old = first.find((d) => d.customPearl != null)!;
  const edited = { ...old, name: "edited", gpu: "RTX 5080", count: 2, hoursPerDay: 12, rented: true, rentDaily: 96, future: "kept" };
  const second = syncDevices([first[0], edited], [{ monitor: monitor(), stats: stats(["rig"], 700e12) }]);
  assert.equal(second.find((d) => d.id === "manual")!.customPearl, undefined);
  const now = second.find((d) => d.id === edited.id)!;
  for (const key of ["name", "gpu", "count", "hoursPerDay", "rented", "rentDaily", "future"] as const) assert.equal(now[key], edited[key]);
  assert.equal(now.customPearl, 700); assert.ok(now.updated > edited.updated);
});
test("A6: failed sync keeps samples, pause/orphans create tombstones; duplicate workers and name collisions retain unique ids", () => {
  const first = syncDevices([], [{ monitor: monitor(), stats: stats(["rig", "rig"]) }]);
  assert.equal(first.length, 1);
  assert.deepEqual(syncDevices(first, [{ monitor: monitor(), failed: true }]), first);
  assert.deepEqual(syncDevices(first, [{ monitor: monitor(), stats: { ...stats(), missing: true } }]), first);
  assert.equal(syncDevices(first, [{ monitor: monitor("watch", { paused: true }), stats: stats() }])[0].deleted, true);
  const other = monitor("other", { addr: "prl1" + "b".repeat(38) });
  const collision = syncDevices(first, [{ monitor: monitor(), stats: stats() }, { monitor: other, stats: stats() }]);
  assert.equal(collision.length, 2); assert.equal(new Set(collision.map((d) => d.id)).size, 2);
  const f2 = syncDevices([], [{ monitor: monitor("f2", { pool: "F2Pool", addr: "a".repeat(32), acct: "name" }), stats: stats([]) }]);
  assert.equal(f2[0].customPearl, 500); assert.match(f2[0].sourceKey!, /f2pool/);
});
test("A6: old configs get device/parameter defaults, device tombstones merge and unknown data round trips", () => {
  const a = normalizeConfig({ ...configOf(defaults()), devices: undefined, fleetSettings: undefined });
  assert.deepEqual(a.devices, []); assert.equal(a.fleetSettings!.powerBudgetW, 3000);
  const b = normalizeConfig({ ...a, devices: [device("UUID-ABC", { future: { keep: true } })] });
  const c = mergeConfig(b, { ...a, devices: [device("UUID-ABC", { updated: 2, deleted: true })] });
  assert.equal(c.devices![0].deleted, true); assert.deepEqual(c.devices![0].future, { keep: true });
  for (const count of [0, 257]) assert.throws(() => normalizeDevice(device("bad", { count })));
  for (const powerBudgetW of [499, 30001]) assert.throws(() => normalizeFleet({ powerBudgetW }));
});

test("cabinet power defaults off for new and existing calculators and preserves explicit choices", () => {
  assert.equal(fleetDefaults().powerBudgetEnabled, false);
  assert.equal(normalizeFleet({ powerBudgetW: 6500 }).powerBudgetEnabled, false);
  for (const enabled of [true, false]) {
    const state = defaults();
    state.fleetSettings = normalizeFleet({ powerBudgetW: 6500, powerBudgetEnabled: enabled });
    const restored = normalizeConfig(JSON.parse(JSON.stringify(configOf(state))));
    assert.equal(restored.fleetSettings!.powerBudgetEnabled, enabled);
    assert.equal(restored.fleetSettings!.powerBudgetW, 6500);
  }
  for (const powerBudgetEnabled of [1, "true", null]) assert.throws(() => normalizeFleet({ powerBudgetEnabled }), /invalid_config/);
});
test("到达目标价: a reach rule is a valid alert, with no window", () => {
  const rule = { id: "UUID-REACH", updated: 100, kind: "reach" as const, value: 0.6, window: 0, enabled: true, seen_fired: 0, repeat: true };
  const cfg = normalizeConfig({ ...configOf(defaults()), rules: [rule] });
  assert.equal(cfg.rules[0].kind, "reach");
  assert.throws(() => normalizeConfig({ ...configOf(defaults()), rules: [{ ...rule, window: 3600 }] }), /invalid_config/);
  assert.throws(() => normalizeConfig({ ...configOf(defaults()), rules: [{ ...rule, kind: "nope" as "reach" }] }), /invalid_config/);
});

// 我的设备 groups (iOS DeviceGroupTests): sites with their own power price, a hosting fee and a budget.
const group = (id: string, members: string[], patch: Partial<DeviceGroup> = {}): DeviceGroup => ({ id, name: id, power: "standard", kwhPrice: 0, fee: "none", feeAmount: 0, members, ...patch });
test("groups: free power and an own rate replace the default price; rented rigs ignore the site", () => {
  const c = ctx(); c.input.electricity = .1;
  c.settings.groups = [group("dc", ["dc"], { power: "perKWh", kwhPrice: .05, currency: "USD" }), group("solar", ["SOLAR", "cloud"], { power: "free" })];
  const r = fleet([device("home"), device("dc"), device("solar"), device("cloud", { rented: true, rentDaily: 80, rentCurrency: "CNY" })], catalog, c, 0);
  const row = (id: string) => r.rows.find((x) => x.device.id === id)!;
  close(row("home").power, .45 * 24 * .1); close(row("dc").power, .45 * 24 * .05); close(row("solar").power, 0);
  assert.equal(row("solar").group, "solar");               // the app writes member ids upper-case
  close(row("cloud").rent, 8); close(row("cloud").power, 0); close(row("cloud").hosting, 0);
  close(r.power, .45 * 24 * .15);
});
test("groups: a monthly fee is charged once and only with a device; a per-card fee scales with cards", () => {
  const c = ctx();
  c.settings.groups = [group("rack", ["a", "b"], { power: "free", fee: "monthly", feeAmount: 300, currency: "USD" }),
    group("host", ["h", "rig"], { power: "free", fee: "perCard", feeAmount: 60, currency: "USD" }), group("empty", [], { fee: "monthly", feeAmount: 999, currency: "USD" })];
  const r = fleet([device("a", { count: 2 }), device("b", { count: 3 }), device("h", { count: 4 }), device("rig", { customPearl: 625 }), device("loose")], catalog, c, 0);
  close(r.hosting, 10 + 8 + 5);                              // 300/30 once; 60/30 × 4 cards; 2.5 card-equivalents
  const [rack, host, empty] = r.sites;
  close(rack.hosting, 10); close(host.hosting, 13); assert.equal(empty.count, 0); assert.equal(empty.net, null);
  close(r.net, rack.net! + host.net! + r.loose.net!);
  close(r.net30, projection(r.rev, r.power + r.rent + r.hosting, 0, 30)!);
});
test("groups: amounts typed in the local currency read back unchanged; a USD group converts", () => {
  const c = ctx();   // CNY at 10
  const g = setGroupAmounts(group("s", []), c, { kwh: .35 });
  assert.equal(g.currency, "CNY"); close(groupElectricity({ ...g, power: "perKWh" }, c) * c.rate, .35);
  const both = setGroupAmounts(g, c, { fee: 3000 });
  close(both.kwhPrice, .35); close(groupFeeUSD({ ...both, fee: "monthly" }, c), 300);
  close(groupElectricity(group("us", [], { power: "perKWh", kwhPrice: .08, currency: "USD" }), c), .08);
  // A mode this build doesn't know reads as the default.
  close(groupElectricity(group("x", [], { power: "solarTariff", kwhPrice: 9 }), c), c.input.electricity);
  assert.equal(groupFeeUSD(group("x", [], { fee: "weekly", feeAmount: 9 }), c), 0);
});
test("groups: moving keeps a device in one group; bad entries are dropped, the config isn't", () => {
  const moved = moveToGroup([group("one", ["A", "b"]), group("two", [])], ["a"], "two");
  assert.deepEqual(moved.map((g) => g.members), [["b"], ["a"]]);
  assert.deepEqual(moveToGroup(moved, ["B"], null).map((g) => g.members), [[], ["a"]]);
  const kept = normalizeGroups([group("ok", ["x"]), group("ok", []), { ...group("bad", ["has space"]) }, { ...group("neg", []), kwhPrice: -1 }, { ...group("big", []), name: "x".repeat(101) }]);
  assert.deepEqual(kept.map((g) => g.id), ["ok"]);
  assert.throws(() => normalizeGroups("nope"));
  assert.equal(normalizeFleet({ ...fleetDefaults(), groups: [group("ok", [])] }).groups?.length, 1);
});
test("groups: travel in the uploaded config and survive a merge", () => {
  const state = defaults();
  state.fleetSettings = { ...fleetDefaults(), groups: [group("DC-1", ["11111111-1111-4111-8111-111111111111"], { power: "perKWh", kwhPrice: .35, currency: "CNY", fx: 7.2, budgetW: 9000 })] };
  const sent = configOf(state);
  assert.deepEqual(sent.fleetSettings?.groups, state.fleetSettings.groups);
  const theirs = { ...configOf(defaults()), settingsUpdated: 1 };
  assert.deepEqual(mergeConfig({ ...sent, settingsUpdated: 5 }, theirs).fleetSettings?.groups, state.fleetSettings.groups);
});

test("A6: a device's own power draw replaces the chip estimate; a rig the pool credits nothing for a day draws nothing", () => {
  const c = ctx();
  const box = device("box", { count: 4, watts: 380 }), rig = device("rig", { customPearl: 750, watts: 1500 });
  close(deviceWatts(box, c, gpu), 380); close(deviceWatts(rig, c, gpu), 1500); close(defaultDeviceWatts(rig, c, gpu), 1350);
  const r = fleet([box, rig], catalog, c, 0);
  assert.equal(r.watts, 380 * 4 + 1500); close(r.power, (380 * 4 + 1500) / 1000 * 24 * c.input.electricity);
  // Earnings still come from the pool's 24h hashrate.
  close(fleet([rig], catalog, c, 0).rev, fleet([device("rig", { customPearl: 750 })], catalog, c, 0).rev);
  close(deviceWatts(device("dead", { customPearl: 0, watts: 600 }), c, gpu), 0);
  assert.equal(fleet([device("cloud", { rented: true, watts: 999 })], catalog, c, 0).power, 0);
  assert.equal(normalizeDevice(device("cleared", { watts: null })).watts, null);
  for (const watts of [-1, Infinity, 1e8, "500" as unknown as number]) assert.throws(() => normalizeDevice(device("bad", { watts })));
});
test("A6: a refresh re-reads synced rigs' 24h hashrates without adding, dropping or resetting them", () => {
  const m = monitor(), prefix = `AlphaPool|${addr}|`;
  const a = device("a", { customPearl: 300, sourceKey: prefix + "a", watts: 700, name: "Renamed" });
  const b = device("b", { customPearl: 300, sourceKey: prefix + "b" }), gone = device("c", { customPearl: 300, sourceKey: prefix + "c" });
  const manual = device("manual"), other = device("other", { customPearl: 5, sourceKey: "Kryptex|prl1zzz|w" });
  const devices = [manual, a, b, gone, other];
  assert.deepEqual(syncedMonitors(devices, [m, monitor("idle", { addr: "prl1" + "b".repeat(38) })]).map((x) => x.id), ["watch"]);
  const s = stats(["a", "b", "new"], 520e12); s.workers[1].rates = { live: 0, day: 0 };
  const next = refreshHashrates(devices, [{ monitor: m, stats: s }])!;
  assert.deepEqual(next.map((d) => d.id), devices.map((d) => d.id));
  assert.equal(next[1].customPearl, 520); assert.equal(next[1].watts, 700); assert.equal(next[1].name, "Renamed"); assert.ok(next[1].updated > 1);
  assert.equal(next[2].customPearl, 0);           // listed, idle all day
  assert.equal(next[3].customPearl, 300);         // not listed: unchanged
  assert.equal(next[0], manual); assert.equal(next[4], other);
  assert.equal(refreshHashrates(next, [{ monitor: m, stats: s }]), null);              // nothing new: nothing to save
  assert.equal(refreshHashrates(devices, [{ monitor: m, failed: true }]), null);       // a failed read changes nothing
});
