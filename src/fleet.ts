import type { Device, DeviceGroup, FleetSettings, CalculatorInput, Network, Monitor, Stats, RentSetting } from "./types.ts";
import { fresh } from "./store.ts";
import { hashrate24h, enabledMonitors } from "./monitors.ts";
import { difficultyAgo, type NetworkPoint } from "./market.ts";

export type GPU = { name: string; th: number; watts: number; price: number; rentDefault: number };
export const fleetDefaults = (): FleetSettings => ({ powerBudgetW: 3000, powerBudgetEnabled: false, syncWPerTH: 1.8, selfDilution: false, fxManual: false, manualFX: 7.2, rentEnabled: true, growthMode: "auto", rents: {} });
export function normalizeFleet(value: unknown): FleetSettings {
  if (value != null && (typeof value !== "object" || Array.isArray(value))) throw new Error("invalid_config");
  const c = { ...fleetDefaults(), ...(value || {}) } as FleetSettings;
  for (const [k, lo, hi] of [["powerBudgetW", 500, 30000], ["syncWPerTH", 0, 5], ["manualFX", .0001, 1e9]] as const) if (!Number.isFinite(c[k]) || c[k] < lo || c[k] > hi) throw new Error("invalid_config");
  for (const k of ["powerBudgetEnabled", "selfDilution", "fxManual", "rentEnabled"] as const) if (typeof c[k] !== "boolean") throw new Error("invalid_config");
  if (!["auto", "manual"].includes(c.growthMode) || !c.rents || typeof c.rents !== "object" || Array.isArray(c.rents)) throw new Error("invalid_config");
  if (c.sortKey != null && !["ownNet", "rentNet", "breakEvenRent", "hash", "efficiency"].includes(c.sortKey)) throw new Error("invalid_config");
  if (c.selectedGPU != null && (typeof c.selectedGPU !== "string" || c.selectedGPU.length > 64)) throw new Error("invalid_config");
  for (const r of Object.values(c.rents)) if (!r || !Number.isFinite(r.daily) || r.daily < 0 || r.daily > 2400000 || typeof r.currency !== "string" || (r.fx != null && (!Number.isFinite(r.fx) || r.fx <= 0))) throw new Error("invalid_config");
  if (c.groups != null) c.groups = normalizeGroups(c.groups);
  return c;
}

// MARK: - 我的设备 groups (iOS DeviceGroup / PRLStore groups)

const ident = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9-]{1,64}$/.test(v);
const amountOK = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1e9;
/** The worker's rules (alerts/src/account-config.js deviceGroups); an entry that breaks them is dropped, not the config. */
export function normalizeGroups(value: unknown): DeviceGroup[] {
  if (!Array.isArray(value)) throw new Error("invalid_config");
  const ids = new Set<string>(), out: DeviceGroup[] = [];
  for (const g of value as Partial<DeviceGroup>[]) {
    if (out.length >= 100 || !g || typeof g !== "object" || !ident(g.id) || ids.has(g.id) || typeof g.name !== "string" || g.name.length > 100 ||
      typeof g.power !== "string" || g.power.length > 32 || typeof g.fee !== "string" || g.fee.length > 32 || !amountOK(g.kwhPrice) || !amountOK(g.feeAmount) ||
      (g.currency != null && (typeof g.currency !== "string" || g.currency.length > 16)) || (g.fx != null && (!Number.isFinite(g.fx) || g.fx <= 0)) ||
      (g.budgetW != null && (!Number.isFinite(g.budgetW) || g.budgetW <= 0 || g.budgetW > 1e7)) || !Array.isArray(g.members) || g.members.length > 2000 || !g.members.every(ident)) continue;
    ids.add(g.id);
    out.push({ id: g.id, name: g.name, power: g.power, kwhPrice: g.kwhPrice, fee: g.fee, feeAmount: g.feeAmount, members: g.members,
      ...(g.currency != null ? { currency: g.currency } : {}), ...(g.fx != null ? { fx: g.fx } : {}), ...(g.budgetW != null ? { budgetW: g.budgetW } : {}) });
  }
  return out;
}
/** Device id (lower-cased: the app writes UUIDs upper-case) → its group; a device two groups list counts in the first. */
export function groupIndex(groups: readonly DeviceGroup[] = []) {
  const index = new Map<string, DeviceGroup>();
  for (const g of groups) for (const id of g.members) if (!index.has(id.toLowerCase())) index.set(id.toLowerCase(), g);
  return index;
}
/** 1 USD → the currency a group's amounts are in. */
export const groupRate = (g: DeviceGroup, ctx: EconomicsContext) => rentalRate({ daily: 0, currency: g.currency || ctx.code, fx: g.fx }, ctx);
/** USD per kWh an owned device pays: its group's own price, nothing, or the 参数 electricity price. */
export const groupElectricity = (g: DeviceGroup | undefined, ctx: EconomicsContext) =>
  g?.power === "free" ? 0 : g?.power === "perKWh" ? g.kwhPrice / groupRate(g, ctx) : ctx.input.electricity;
/** The group's fee a month (or a card a month) in USD; nothing without a known fee mode. */
export const groupFeeUSD = (g: DeviceGroup, ctx: EconomicsContext) => g.fee === "monthly" || g.fee === "perCard" ? g.feeAmount / groupRate(g, ctx) : 0;
/** Amounts typed in the local currency: both re-expressed in it so the pair keeps one currency tag. */
export function setGroupAmounts(g: DeviceGroup, ctx: EconomicsContext, patch: { kwh?: number; fee?: number }): DeviceGroup {
  const local = (v: number) => v / groupRate(g, ctx) * ctx.rate;
  return { ...g, kwhPrice: Math.max(0, patch.kwh ?? local(g.kwhPrice)), feeAmount: Math.max(0, patch.fee ?? local(g.feeAmount)), currency: ctx.code, fx: ctx.rate };
}
/** Move devices into a group (null = out of every group); a device is in at most one. */
export function moveToGroup(groups: readonly DeviceGroup[], ids: readonly string[], to: string | null): DeviceGroup[] {
  const moving = new Set(ids.map((id) => id.toLowerCase()));
  return groups.map((g) => {
    const members = g.members.filter((id) => !moving.has(id.toLowerCase()));
    return { ...g, members: g.id === to ? [...members, ...ids] : members };
  });
}
export function normalizeDevice(o: Device): Device {
  if (!o || typeof o !== "object" || !/^[A-Za-z0-9-]{1,64}$/.test(o.id) || !Number.isSafeInteger(o.updated) || o.updated < 0) throw new Error("invalid_config");
  if (o.deleted) return o;
  const d = { name: "", gpu: "RTX 4090", count: 1, rented: false, hoursPerDay: 24, ...(o as Partial<Device>), id: o.id, updated: o.updated } as Device;
  if (typeof d.name !== "string" || d.name.length > 128 || typeof d.gpu !== "string" || d.gpu.length > 64 || !Number.isInteger(d.count) || d.count < 1 || d.count > 256 || typeof d.rented !== "boolean" || !Number.isFinite(d.hoursPerDay) || d.hoursPerDay < 0 || d.hoursPerDay > 24) throw new Error("invalid_config");
  for (const k of ["customPearl", "rentDaily"] as const) if (d[k] != null && (!Number.isFinite(d[k]) || d[k]! < 0 || d[k]! > 1e12)) throw new Error("invalid_config");
  if (d.rentFX != null && (!Number.isFinite(d.rentFX) || d.rentFX <= 0)) throw new Error("invalid_config");
  if (d.watts != null && (!Number.isFinite(d.watts) || d.watts < 0 || d.watts > 1e7)) throw new Error("invalid_config");
  if (d.sourceKey != null && (typeof d.sourceKey !== "string" || d.sourceKey.length > 1024)) throw new Error("invalid_config");
  return d;
}
export function projection(revenue: number | null, cost: number, growth: number, days: number) {
  if (revenue == null) return null;
  const r = growth / 100 <= -.99 ? 1 : (1 + growth / 100) ** (-1 / 30);
  return revenue * (Math.abs(r - 1) < 1e-12 ? days : (1 - r ** days) / (1 - r)) - cost * days;
}
/// Auto growth: the last 7 days' difficulty change, as a monthly rate. difficulty7d is the window's mean,
/// so it goes through difficultyAgo to the difficulty 7 days back (see market.ts). With the difficulty
/// at twice the mean or more there is no such start, and a climb that steep is past the cap anyway.
export function effectiveGrowth(settings: FleetSettings, c: CalculatorInput, n?: Network | null, points?: readonly NetworkPoint[]) {
  if (settings.growthMode !== "auto" || c.price != null || c.yield != null || c.networkHash != null || !n?.difficulty) return c.growth;
  const ago = difficultyAgo(n, "7d", points);
  return ago ? Math.min(200, Math.max(-20, (n.difficulty / ago - 1) * 30 / 7 * 100)) : n.difficulty7d ? 200 : c.growth;
}
export type EconomicsContext = { input: CalculatorInput; settings: FleetSettings; price: number | null; unit: number | null; networkHash: number | null; code: string; rate: number; rates: Record<string, number> };
export const rentalRate = (r: RentSetting, ctx: EconomicsContext) => r.currency === "USD" ? 1 : r.currency === ctx.code ? ctx.rate : ctx.rates[r.currency] || r.fx || ctx.rate;
export const gpuRent = (g: GPU, ctx: EconomicsContext): RentSetting => ctx.settings.rents[g.name] || { daily: g.rentDefault, currency: ctx.code };
export const deviceHash = (d: Device, gpu?: GPU) => d.customPearl ?? gpu?.th ?? 0;
export const deviceCards = (d: Device, gpu?: GPU) => d.customPearl != null && gpu?.th ? d.customPearl / gpu.th : d.count;
/** The chip-based estimate of one unit's draw (a card; a synced rig's card-equivalents), what a power override replaces. */
export const defaultDeviceWatts = (d: Device, ctx: EconomicsContext, gpu?: GPU) => d.customPearl != null ? gpu ? Math.max(1, deviceCards(d, gpu)) * gpu.watts : d.customPearl * ctx.settings.syncWPerTH : gpu?.watts || 0;
/** One unit's draw, W (iOS PRLStore.devWatts): the user's own figure when set. A synced rig the pool credits nothing for a day is off. */
export const deviceWatts = (d: Device, ctx: EconomicsContext, gpu?: GPU) => d.customPearl != null && d.customPearl <= 0 ? 0 : d.watts ?? defaultDeviceWatts(d, ctx, gpu);
/** Per unit of the device. Rented rigs pay their rent only (all-in): a group's power price and fee don't apply. */
export function deviceEcon(d: Device, ctx: EconomicsContext, unit: number | null, g?: GPU, group?: DeviceGroup) {
  const duty = Math.max(0, Math.min(24, d.hoursPerDay)) / 24, prl = unit == null ? null : deviceHash(d, g) * unit * duty;
  const rev = prl != null && ctx.price != null ? prl * ctx.price * (1 - ctx.input.fee / 100) : null;
  const power = d.rented ? 0 : deviceWatts(d, ctx, g) / 1000 * 24 * groupElectricity(group, ctx) * duty;
  // A per-card fee is owed whether or not the card runs all day; a synced rig counts its card-equivalents (at least one).
  const hosting = !d.rented && group?.fee === "perCard" ? groupFeeUSD(group, ctx) / 30 * (d.customPearl != null && g ? Math.max(1, deviceCards(d, g)) : 1) : 0;
  const rentSetting = g ? gpuRent(g, ctx) : { daily: 0, currency: ctx.code };
  const rent = d.rented ? (d.rentDaily != null ? d.rentDaily / rentalRate({ daily: d.rentDaily, currency: d.rentCurrency || rentSetting.currency, fx: d.rentFX }, ctx) : rentSetting.daily / rentalRate(rentSetting, ctx) * (d.customPearl != null ? deviceCards(d, g) : 1)) * duty : 0;
  return { prl, rev, power, rent, hosting, net: rev == null ? null : rev - power - rent - hosting };
}
export function fleet(devices: Device[], catalog: GPU[], ctx: EconomicsContext, growth: number) {
  const live = devices.filter((d) => !d.deleted), byName = (name: string) => catalog.find((g) => g.name === name);
  const hash = live.reduce((n, d) => n + deviceHash(d, byName(d.gpu)) * d.count, 0);
  const dilution = ctx.settings.selfDilution && hash > 0 && ctx.networkHash ? ctx.networkHash / (ctx.networkHash + hash * 1e12) : 1;
  const unit = ctx.unit == null ? null : ctx.unit * dilution;
  const groups = ctx.settings.groups || [], index = groupIndex(groups);
  let cards = 0, owned = 0, rented = 0, watts = 0, power = 0, rent = 0, hosting = 0, hardware = 0;
  let prl: number | null = ctx.unit == null ? null : 0, rev: number | null = ctx.price == null || ctx.unit == null ? null : 0;
  const rows = live.map((d) => {
    const g = byName(d.gpu), group = index.get(d.id.toLowerCase()), e = deviceEcon(d, ctx, unit, g, group), n = d.count;
    cards += n; if (d.rented) rented += n; else { owned += n; watts += deviceWatts(d, ctx, g) * n; hardware += (d.customPearl != null ? deviceCards(d, g) : 1) * (g?.price || 0) * n; }
    power += e.power * n; rent += e.rent * n; hosting += e.hosting * n; if (prl != null && e.prl != null) prl += e.prl * n; if (rev != null && e.rev != null) rev += e.rev * n;
    return { device: d, group: group?.id ?? null, ...e, power: e.power * n, rent: e.rent * n, hosting: e.hosting * n, watts: d.rented ? 0 : deviceWatts(d, ctx, g) * n, net: e.net == null ? null : e.net * n };
  });
  // A group's flat monthly fee, once, while it has a device (an empty group set up ahead isn't charged yet).
  const site = (id: string | null) => {
    const own = rows.filter((r) => r.group === id), g = groups.find((x) => x.id === id);
    const flat = g?.fee === "monthly" && own.length ? groupFeeUSD(g, ctx) / 30 : 0;
    const net = own.some((r) => r.net == null) ? null : own.reduce((n, r) => n + r.net!, 0) - flat;
    return { group: g ?? null, count: own.length, watts: own.reduce((n, r) => n + r.watts, 0), flat, hosting: own.reduce((n, r) => n + r.hosting, 0) + flat, net: own.length ? net : null, rows: own };
  };
  const sites = groups.map((g) => site(g.id)), loose = site(null);
  hosting += sites.reduce((n, s) => n + s.flat, 0);
  const cost = power + rent + hosting;
  return { count: live.length, cards, owned, rented, hash, dilution, unit, watts, power, rent, hosting, cost, hardware, prl, rev, net: rev == null ? null : rev - cost, net30: projection(rev, cost, growth, 30), net90: projection(rev, cost, growth, 90), rows, sites, loose };
}
export function gpuEconomics(g: GPU, ctx: EconomicsContext, growth: number) {
  const daily = ctx.unit == null ? null : g.th * ctx.unit;
  const gross = daily != null && ctx.price != null ? daily * ctx.price : null, rev = gross == null ? null : gross * (1 - ctx.input.fee / 100);
  const power = g.watts / 1000 * 24 * ctx.input.electricity, r = gpuRent(g, ctx), rent = r.daily / rentalRate(r, ctx), extra = ctx.input.rentCoversPower ? 0 : power, cost = rent + extra;
  return { g, daily, gross, rev, power, rent, cost, ownNet: rev == null ? null : rev - power, rentNet: rev == null ? null : rev - cost,
    roi: rev == null ? null : cost > 0 ? (rev - cost) / cost * 100 : 0, breakEvenRent: rev == null ? null : (rev - extra) / 24,
    breakEvenPrice: daily && (1 - ctx.input.fee / 100) > 0 ? cost / (daily * (1 - ctx.input.fee / 100)) : null,
    breakEvenNetwork: rev != null && ctx.networkHash != null ? cost > 0 ? ctx.networkHash * rev / cost : 0 : null,
    net30: projection(rev, power, growth, 30), net90: projection(rev, power, growth, 90), efficiency: g.th / g.watts };
}
const addressKey = (m: Monitor) => m.pool === "F2Pool" ? `https://www.f2pool.com/mining-user/${m.addr}?user_name=${encodeURIComponent(m.acct || "")}`.toLowerCase() : m.addr.toLowerCase();
/** A monitor's rigs as the device sync sees them (iOS PRLStore.syncRigs): each at its 24h average where the pool publishes one
 * per rig, else its freshest figure; one rig for the address when the pool has no per-rig figures. `idle` keeps rigs listed at 0. */
export function syncRigs(m: Monitor, s: Stats, idle = false) {
  const prefix = `${m.pool}|${addressKey(m)}|`;
  const workerHash = (w: Stats["workers"][number]) => w.rates.day || w.rates.live || w.rates.m15 || w.rates.m30 || 0;
  const workers = (s.workers || []).filter((w) => idle || workerHash(w) > 0);
  return workers.length ? workers.map((w) => ({ name: m.pool + "·" + w.name, key: prefix + w.name, hash: workerHash(w) / 1e12 }))
    : idle || hashrate24h(s) > 0 ? [{ name: m.pool + "·" + addressKey(m).slice(-6), key: prefix + "_address", hash: hashrate24h(s) / 1e12 }] : [];
}
/** iOS PRLStore.refreshSyncedHashrates: bring synced devices' 24h hashrates up to date without adding or dropping any. A rig the
 * pool no longer lists, or a monitor that failed, keeps its figure. null when nothing changes (nothing to save or upload). */
export function refreshHashrates(devices: Device[], results: { monitor: Monitor; stats?: Stats; failed?: boolean }[]): Device[] | null {
  const rates = new Map<string, number>();
  for (const { monitor, stats, failed } of results) {
    if (failed || !stats || stats.missing) continue;
    for (const r of syncRigs(monitor, stats, true)) if (!rates.has(r.key)) rates.set(r.key, r.hash);
  }
  let changed = false;
  const next = devices.map((d) => {
    const h = d.deleted || d.customPearl == null || !d.sourceKey ? undefined : rates.get(d.sourceKey);
    if (h == null || !Number.isFinite(h) || h < 0 || Math.abs(h - d.customPearl!) <= 1e-9) return d;
    changed = true;
    return { ...d, customPearl: h, updated: Math.max(fresh(), d.updated + 1) };
  });
  return changed ? next : null;
}
/** The monitors whose synced devices a refresh reads: enabled ones with at least one synced device. */
export const syncedMonitors = (devices: Device[], monitors: Monitor[]) => {
  const prefixes = new Set(devices.filter((d) => !d.deleted && d.customPearl != null && d.sourceKey).map((d) => d.sourceKey!.slice(0, d.sourceKey!.lastIndexOf("|") + 1)));
  return enabledMonitors(monitors).filter((m) => prefixes.has(`${m.pool}|${addressKey(m)}|`));
};
/// PRLStore.syncFromPools: preserve edits/errors, replace orphaned samples with tombstones.
export function syncDevices(previous: Device[], results: { monitor: Monitor; stats?: Stats; failed?: boolean }[]): Device[] {
  const live = previous.filter((d) => !d.deleted), synced = live.filter((d) => d.customPearl != null), byKey = new Map(synced.filter((d) => d.sourceKey).map((d) => [d.sourceKey!, d])), byName = new Map(synced.map((d) => [d.name, d]));
  const next = live.filter((d) => d.customPearl == null), keys = new Set<string>(), ids = new Set(next.map((d) => d.id));
  for (const { monitor: m, stats: s, failed } of results) {
    if (!enabledMonitors([m]).length) continue;
    const prefix = `${m.pool}|${addressKey(m)}|`;
    if (failed || !s || s.missing) {
      for (const d of synced) if ((d.sourceKey?.startsWith(prefix) || (!d.sourceKey && d.name.startsWith(m.pool + "·"))) && !ids.has(d.id)) { next.push(d); ids.add(d.id); if (d.sourceKey) keys.add(d.sourceKey); }
      continue;
    }
    for (const r of syncRigs(m, s)) {
      if (keys.has(r.key)) continue;
      keys.add(r.key);
      const old = byKey.get(r.key) || byName.get(r.name);
      const d = { ...(old || { id: crypto.randomUUID(), updated: 0, name: r.name, gpu: "RTX 4090", count: 1, rented: false, hoursPerDay: 24 }), customPearl: r.hash, sourceKey: r.key };
      if (ids.has(d.id)) d.id = crypto.randomUUID();
      if (!d.name.trim()) d.name = r.name;
      if (!old || JSON.stringify({ ...d, updated: old.updated }) !== JSON.stringify(old)) d.updated = Math.max(fresh(), (old?.updated || 0) + 1);
      next.push(d); ids.add(d.id);
    }
  }
  const deleted = previous.filter((d) => d.deleted), removed = synced.filter((d) => !ids.has(d.id)).map((d) => ({ ...d, deleted: true, updated: Math.max(fresh(), d.updated + 1) }));
  return [...deleted, ...removed, ...next];
}
/** After a pool sync (iOS PRLStore.reconcileGroups): a worker seen for the first time joins the group its siblings on the
 * same pool address are in (a new rig in the same data centre), and devices that are gone leave every group. */
export function reconcileGroups(groups: readonly DeviceGroup[], previous: readonly Device[], next: readonly Device[]): DeviceGroup[] {
  if (!groups.length) return [...groups];
  const index = groupIndex(groups), known = new Set(previous.filter((d) => !d.deleted).map((d) => d.id.toLowerCase()));
  const siteOf = (d: Device) => d.sourceKey?.includes("|") ? d.sourceKey.slice(0, d.sourceKey.lastIndexOf("|")) : null;
  const groupAt = new Map<string, string>();
  for (const d of previous) { const s = siteOf(d), g = index.get(d.id.toLowerCase()); if (s && g && !groupAt.has(s)) groupAt.set(s, g.id); }
  const live = next.filter((d) => !d.deleted), present = new Set(live.map((d) => d.id.toLowerCase()));
  return groups.map((g) => ({ ...g, members: [...g.members.filter((id) => present.has(id.toLowerCase())),
    ...live.filter((d) => d.customPearl != null && !known.has(d.id.toLowerCase()) && groupAt.get(siteOf(d) ?? "") === g.id).map((d) => d.id)] }));
}
