import type { PoolOverview, PoolPayout } from "./types.ts";
import type { PoolTab } from "./pool-comparison.ts";
import { costSchemes } from "./real-cost-content.ts";
import { delistedSlug, delistedViewKey } from "./delisted-pools.ts";

/** The pools with a Real Cost explainer (real-cost-content.ts), by the id the overview gives them. */
export const costPools = [
  { slug: "pearl-fortune", name: "Pearl Fortune", id: "https://pearlfortune.org/" },
  { slug: "lucky", name: "Lucky Pool", id: "https://pearl.luckypool.io/" },
  { slug: "kryptex", name: "Kryptex", id: "https://prl.kryptex.network/" },
  { slug: "f2pool", name: "F2Pool", id: "https://www.f2pool.com/" },
  { slug: "peryn", name: "Peryn", id: "https://peryn.ai/" },
  // Delisted (2026-11-17): its page only opens in the owner's delisted view.
  { slug: "pearlhash", name: "PearlHash", id: "https://pearlhash.xyz/" },
  { slug: "herominers", name: "HeroMiners", id: "https://pearl.herominers.com/" },
  { slug: "pearlhashio", name: "Pearlhash.io", id: "https://pearlhash.io/" },
] as const;

export type PoolCostRoute = { slug: string; scheme: string | null; tier: "founding" | "standard" | null };
const schemeValue = (value: string | null | undefined) => value && /^[A-Z0-9+_-]{1,16}$/i.test(value) ? value.toUpperCase() : null;
export function poolCostSlug(pool: Pick<PoolOverview, "id" | "name">) {
  const known = costPools.find((p) => p.id === pool.id);
  if (known) return known.slug;
  try {
    const u = new URL(pool.id);
    return `${u.hostname}${u.pathname === "/" ? "" : u.pathname}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100) || "unknown";
  } catch {
    return pool.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100) || "unknown";
  }
}
export function poolCostHref(pool: Pick<PoolOverview, "id" | "name"> | string, scheme?: string | null, tier?: string | null) {
  const slug = typeof pool === "string" ? pool : poolCostSlug(pool);
  const q = new URLSearchParams();
  const s = schemeValue(scheme);
  if (s) q.set("scheme", s);
  if (tier === "founding" || tier === "standard") q.set("tier", tier);
  return `#pools/real-cost/${encodeURIComponent(slug)}${q.size ? "?" + q : ""}`;
}
/** The overview's arrow beside a Real Cost: only for a pool with an explainer and a figure to explain, to the
 *  scheme that has one (the row's own scheme first). A payout without a scheme on a single-scheme pool counts. */
export function poolCostDetailHref(pool: Pick<PoolOverview, "id" | "scheme" | "solo">, payouts: readonly Pick<PoolPayout, "scheme" | "solo" | "realFeePercent">[]) {
  const catalog = costPools.find((p) => p.id === pool.id);
  if (!catalog || pool.solo) return null;
  const explained = costSchemes(catalog.slug);
  const shared = payouts.filter((p) => !p.solo);
  const schemeOf = (p: Pick<PoolPayout, "scheme">) => p.scheme?.trim().toUpperCase() || (shared.length === 1 && explained.length === 1 ? explained[0] : "");
  const measured = shared.filter((p) => p.realFeePercent != null && Number.isFinite(p.realFeePercent) && explained.includes(schemeOf(p)));
  const own = pool.scheme?.trim().toUpperCase();
  const chosen = measured.find((p) => schemeOf(p) === own) || measured[0];
  return chosen ? poolCostHref(catalog.slug, schemeOf(chosen)) : null;
}
export function parsePoolCostRoute(hash: string): PoolCostRoute | null {
  const [path, query = ""] = hash.split("?", 2);
  const match = /^#pools\/real-cost\/([a-z0-9-]{1,100})$/.exec(path);
  // A delisted pool's page is gone (but in the owner's delisted view); its old links land on the pool list.
  if (!match || (delistedSlug(match[1]) && !delistedViewKey())) return null;
  const q = new URLSearchParams(query), tier = q.get("tier");
  return { slug: match[1], scheme: schemeValue(q.get("scheme")), tier: tier === "founding" || tier === "standard" ? tier : null };
}
/** The pool page's tab in its address: #pools (every pool), #pools/pps, #pools/pplns. A Real Cost page keeps the tab it was
 *  opened from in memory, not in its own address. */
export function parsePoolTab(hash: string): PoolTab {
  const path = hash.split("?", 1)[0];
  return path === "#pools/pps" ? "pps" : path === "#pools/pplns" ? "pplns" : "all";
}
export const poolTabHref = (tab: PoolTab) => tab === "all" ? "#pools" : `#pools/${tab}`;
