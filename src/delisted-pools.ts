import type { Overview, PoolOverview } from "./types.ts";

/** Pools taken down at their owner's request: no row in the pool overview, no Real Cost page, no monitoring.
 *  Matched by domain as well as name, so a pool can't come back through another directory under its domain. */
export const DELISTED_POOLS = [{ name: "PearlHash", host: "pearlhash.xyz" }] as const;

const hostOf = (url: string | null | undefined) => {
  try { return url ? new URL(url).hostname.toLowerCase() : ""; } catch { return ""; }
};
const onHost = (url: string | null | undefined, host: string) => {
  const h = hostOf(url);
  return h === host || h.endsWith("." + host);
};
/** The delisting a monitor's pool name falls under, if any. */
export const delistedPool = (name: string) => DELISTED_POOLS.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
export const delistedRow = (row: Pick<PoolOverview, "id" | "name"> & { url?: string | null }) =>
  DELISTED_POOLS.some((p) => p.name.toLowerCase() === row.name.trim().toLowerCase() || onHost(row.id, p.host) || onHost(row.url, p.host));
const slugOf = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** A Real Cost page address (pool-cost-route.ts) that belonged to a delisted pool: by its old slug or its domain's. */
export const delistedSlug = (slug: string) => DELISTED_POOLS.some((p) => slug === slugOf(p.name) || slug === slugOf(p.host) || slug.startsWith(slugOf(p.host) + "-"));
/** The overview as every page reads it: delisted pools' rows dropped (their hashrate falls into the network's rest). */
export const withoutDelisted = (o: Overview): Overview => Array.isArray(o?.rows) && o.rows.some(delistedRow) ? { ...o, rows: o.rows.filter((r) => !delistedRow(r)) } : o;

/** The owner's delisted view: a key, given once by a link (pearlhub.net/#delisted=<key>), kept in this browser and sent
 *  with /v1/pools, whose reply then keeps the delisted pools' rows (the Worker checks the key; any other reader, a
 *  wrong key included, gets none). "#delisted=off" forgets it. */
const VIEW_STORE = "pearlhub.delistedView";
export const delistedViewKey = (): string => {
  try { return globalThis.localStorage?.getItem(VIEW_STORE) || ""; } catch { return ""; }
};
export const delistedViewHeaders = (): Record<string, string> => {
  const key = delistedViewKey();
  return key ? { "X-Delisted-View": key } : {};
};
/** Takes the key from a #delisted=… link, stores or forgets it and leaves the address at the pool list: true when the
 *  address was such a link. */
export function adoptDelistedViewLink(): boolean {
  const m = /^#delisted=([A-Za-z0-9_-]{0,200})$/.exec(location.hash);
  if (!m) return false;
  try {
    if (!m[1] || m[1] === "off") localStorage.removeItem(VIEW_STORE);
    else localStorage.setItem(VIEW_STORE, m[1]);
  } catch { /* storage refused: nothing kept */ }
  history.replaceState(null, "", `${location.pathname}${location.search}#pools`);
  return true;
}
/** The overview as this browser shows it: delisted rows dropped, unless it holds the delisted view's key. */
export const overviewShown = (o: Overview): Overview => delistedViewKey() ? o : withoutDelisted(o);
