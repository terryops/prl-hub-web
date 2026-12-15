// 挖矿软件 page data. Dev fees are each miner's own statement for pearlhash (README, `--list-algorithms` or release
// notes, checked 2026-12-01); the latest version of each comes from GET /v1/miners (the Worker reads GitHub every 6 h,
// alerts/src/miners.js MINER_REPOS lists the same repositories).
export type Vendor = "NVIDIA" | "AMD" | "Intel";
export type Miner = {
  id: string;
  name: string;
  /// GitHub repositories with releases; a miner with one per GPU maker names the maker on each.
  repos: { repo: string; vendor?: Vendor }[];
  /// Percent of hashrate, on any pool.
  fee: number;
  /// A lower fee on the developer's own pool.
  ownPool?: { name: string; fee: number };
  gpus: Vendor[];
  /// Only these cards, when it is not the maker's whole range.
  cards?: string;
  /// The NVIDIA RTX generations it runs on, when limited (`cards` in words).
  series?: number[];
};
export const MINERS: Miner[] = [
  { id: "onezero", name: "OneZeroMiner", repos: [{ repo: "OneZeroMiner/onezerominer" }], fee: 1, gpus: ["NVIDIA"] },
  { id: "pf", name: "Pearl Fortune Miner", repos: [{ repo: "pearlfortune/pearl-miner" }], fee: 1, ownPool: { name: "Pearl Fortune", fee: 0 }, gpus: ["NVIDIA"] },
  { id: "srb", name: "SRBMiner-MULTI", repos: [{ repo: "doktor83/SRBMiner-Multi" }], fee: 2, gpus: ["NVIDIA", "AMD"] },
  { id: "wildrig", name: "WildRig Multi", repos: [{ repo: "andru-kun/wildrig-multi" }], fee: 0, gpus: ["NVIDIA", "AMD"] },
  { id: "tbm", name: "TeamBlackMiner", repos: [{ repo: "sp-hash/TeamBlackMiner" }], fee: 0.5, gpus: ["NVIDIA", "AMD"] },
  { id: "bz", name: "BzMiner", repos: [{ repo: "bzminer/bzminer" }], fee: 2, gpus: ["NVIDIA", "AMD", "Intel"] },
  { id: "krig", name: "KRig", repos: [{ repo: "kryptex/krig-miner" }], fee: 3, ownPool: { name: "Kryptex", fee: 0 }, gpus: ["NVIDIA", "AMD"] },
  { id: "redpearl", name: "redPeaRL", repos: [{ repo: "redPeaRL-miner/redpearl-miner-releases-nvidia", vendor: "NVIDIA" }, { repo: "redPeaRL-miner/redpearl-miner-releases", vendor: "AMD" }],
    fee: 1, gpus: ["NVIDIA", "AMD"], cards: "RTX 50 · RX 9070 / 9060", series: [50] },
  { id: "rg", name: "RGMiner", repos: [{ repo: "Printscan/rgminer" }], fee: 2, gpus: ["NVIDIA"] },
  { id: "peak", name: "PeakMiner", repos: [{ repo: "peakminer/peakminer" }], fee: 2, gpus: ["NVIDIA"], cards: "RTX 20 / 30 / 40 / 50", series: [20, 30, 40, 50] },
  { id: "ffg", name: "FreeForGem", repos: [{ repo: "pepsykolya/FreeForGem" }], fee: 1, gpus: ["NVIDIA"] },
  { id: "cutlass", name: "Cutlass Miner", repos: [{ repo: "liqdmetal/cutlass-miner-release" }], fee: 2, gpus: ["NVIDIA"], cards: "RTX 30 / 40 / 50", series: [30, 40, 50] },
];

/// Lowest fee first; equal fees keep the list's order.
export const sortedMiners = (list: Miner[] = MINERS) => list.map((m, i) => [m, i] as const).sort((a, b) => a[0].fee - b[0].fee || a[1] - b[1]).map(([m]) => m);

export type Release = { tag: string; at: number | null };
export type Releases = Record<string, Release>;
/// GET /v1/miners, keeping only well-formed entries.
export function readReleases(body: unknown): Releases {
  const r = (body as { releases?: unknown } | null)?.releases;
  const out: Releases = {};
  if (!r || typeof r !== "object") return out;
  for (const [repo, v] of Object.entries(r as Record<string, unknown>)) {
    const tag = (v as Release | null)?.tag, at = (v as Release | null)?.at;
    if (typeof tag === "string" && /^[\w.+-]{1,64}$/.test(tag)) out[repo] = { tag, at: typeof at === "number" && Number.isFinite(at) ? at : null };
  }
  return out;
}
/// "v1.8.7" → "1.8.7"; tags that are not a leading "v" + digit stay as they are.
export const versionOf = (tag: string) => /^v\d/.test(tag) ? tag.slice(1) : tag;
export const releasesUrl = (repo: string) => `https://github.com/${repo}/releases`;

/// "3 days ago" in the page's language: minutes under an hour, hours under a day, then days.
export function ago(at: number, lang: string, t = Date.now() / 1000) {
  const s = Math.max(0, t - at), f = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
  if (s < 3600) return f.format(-Math.max(1, Math.round(s / 60)), "minute");
  if (s < 86400) return f.format(-Math.round(s / 3600), "hour");
  return f.format(-Math.round(s / 86400), "day");
}

/// Our own rigs: each group is one card, same clocks and power limit, each miner's reported median hashrate (TH/s).
/// Newest first: a later test of the same programs on the same card replaces the earlier one.
/// `fee` is what the miner took in that run (Pearl Fortune Miner on Pearl Fortune: 0%).
export type BenchRun = { miner: string; version: string; th: number; fee: number; pool?: string };
export type Bench = { date: string; gpu: string; runs: BenchRun[] };
export const BENCHES: Bench[] = [
  { date: "2026-12-02", gpu: "RTX 5090", runs: [{ miner: "onezero", version: "1.8.7", th: 461.16, fee: 1 }, { miner: "srb", version: "3.9.2", th: 460.96, fee: 2 }] },
  { date: "2026-12-02", gpu: "RTX 4090", runs: [{ miner: "onezero", version: "1.8.7", th: 354.65, fee: 1 }, { miner: "srb", version: "3.9.2", th: 354.41, fee: 2 }] },
  { date: "2026-11-11", gpu: "RTX 5090", runs: [{ miner: "pf", version: "2.3.9", th: 436.39, fee: 0, pool: "Pearl Fortune" }, { miner: "onezero", version: "1.8.5", th: 435.69, fee: 1 }] },
  { date: "2026-11-11", gpu: "RTX 4090", runs: [{ miner: "pf", version: "2.3.9", th: 347.97, fee: 0, pool: "Pearl Fortune" }, { miner: "onezero", version: "1.8.5", th: 349.43, fee: 1 }] },
  { date: "2026-11-11", gpu: "RTX 4090 D", runs: [{ miner: "pf", version: "2.3.9", th: 301.82, fee: 0, pool: "Pearl Fortune" }, { miner: "onezero", version: "1.8.5", th: 301.34, fee: 1 }] },
];
/// Hashrate left after the dev fee.
export const netOf = (r: BenchRun) => r.th * (1 - r.fee / 100);
/// Each run's net against the group's best net, in percent (0 for the best).
export const benchGaps = (b: Bench) => {
  const best = Math.max(...b.runs.map(netOf));
  return b.runs.map((r) => (netOf(r) / best - 1) * 100);
};
export const testedMiners = () => new Set(BENCHES.flatMap((b) => b.runs.map((r) => r.miner)));

/// GET /v1/gpu-hashrate: what each card mines at with Pearl Fortune Miner on Pearl Fortune (the only software that
/// tells a pool its cards): the median its connections report per card (TH/s), how many, from how many addresses.
export type CardRate = { model: string; machines: number; addresses: number; th: number };
const count = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
export function readCardRates(body: unknown): CardRate[] {
  const cards = (body as { cards?: unknown } | null)?.cards;
  if (!Array.isArray(cards)) return [];
  return cards.flatMap((c) => {
    const { model, machines, addresses, reported } = (c ?? {}) as Record<string, unknown>;
    return typeof model === "string" && /^[A-Za-z0-9][\w .+-]{1,47}$/.test(model) && count(machines) && count(addresses) &&
      typeof reported === "number" && reported > 0 && reported < 5000 ? [{ model, machines: machines as number, addresses: addresses as number, th: reported }] : [];
  });
}
/// The card a first visit shows: the one the most addresses mine with.
export const commonCard = (rates: CardRate[]) => [...rates].sort((a, b) => b.addresses - a.addresses || b.machines - a.machines)[0]?.model ?? null;
/// Whether a miner runs on this card. Every card here is NVIDIA (Pearl Fortune Miner runs on nothing else).
export function runsOn(m: Miner, model: string) {
  if (!m.gpus.includes("NVIDIA")) return false;
  if (!m.series) return true;
  const g = model.match(/^RTX ([1-9])0\d0(?!\d)/);
  return !!g && m.series.includes(Number(g[1]) * 10);
}
/// TH/s left after a fee.
export const afterFee = (th: number, fee: number) => th * (1 - fee / 100);
/// Each program's speed on this card against Pearl Fortune Miner's (whose speed the card table is), from our
/// same-card tests: run against it, or against a program that was. A program takes its speed from the newest test
/// that links it; untested programs are missing.
export function speedsOn(gpu: string, benches: Bench[] = BENCHES): Map<string, number> {
  const speed = new Map([["pf", 1]]);
  const runs = benches.filter((b) => b.gpu === gpu).sort((a, b) => b.date.localeCompare(a.date));
  // One test at a time, the newest that links something new, so an older test never wins over a newer one.
  for (let b; (b = runs.find((x) => x.runs.some((r) => speed.has(r.miner)) && x.runs.some((r) => !speed.has(r.miner))));) {
    const known = b.runs.find((r) => speed.has(r.miner))!;
    for (const r of b.runs) if (!speed.has(r.miner)) speed.set(r.miner, speed.get(known.miner)! * r.th / known.th);
  }
  return speed;
}
/// What a program leaves on a pool: the fee there and the hashrate after it (`net`, TH/s); `pool` names the developer's own.
export type PoolLine = { fee: number; pool?: string; net: number };
/// A program measured on this card: its speed there (`gross`, TH/s), what it leaves on any pool and then on its own pool,
/// if it has one, and which of those its tile shows (`at`).
export type Ranked = { miner: Miner; gross: number; lines: PoolLine[]; at: number };
/// The programs measured on this card, the most left after the fee on the pool each shows first (any pool unless `shown`
/// picks another by program; equal results keep the list's order), and those that run on it untested, lowest fee first.
/// Programs that do not run on it are in neither.
export function ranking(model: string, th: number, shown: Record<string, number> = {}): { ranked: Ranked[]; untested: Miner[] } {
  const speed = speedsOn(model), runs = sortedMiners().filter((m) => runsOn(m, model));
  const ranked = runs.filter((m) => speed.has(m.id)).map((miner, i) => {
    const gross = th * speed.get(miner.id)!;
    const lines = [{ fee: miner.fee }, ...(miner.ownPool ? [{ fee: miner.ownPool.fee, pool: miner.ownPool.name }] : [])]
      .map((l) => ({ ...l, net: afterFee(gross, l.fee) }));
    return [{ miner, gross, lines, at: Math.min(Math.max(shown[miner.id] ?? 0, 0), lines.length - 1) }, i] as const;
  }).sort(([a, i], [b, j]) => b.lines[b.at].net - a.lines[a.at].net || i - j).map(([r]) => r);
  return { ranked, untested: runs.filter((m) => !speed.has(m.id)) };
}
