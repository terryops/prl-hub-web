import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { adoptDelistedViewLink, delistedViewHeaders, delistedViewKey, overviewShown, withoutDelisted } from "../src/delisted-pools.ts";
import { parsePoolCostRoute } from "../src/pool-cost-route.ts";

// The owner's delisted view (alerts/src/index.js, X-Delisted-View): a key from a #delisted=… link, kept in this browser.
const g = globalThis as Record<string, unknown>;
const saved = { localStorage: g.localStorage, location: g.location, history: g.history };
afterEach(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete g[k]; else g[k] = v; } });
const storage = (fail = false) => {
  const items = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => (fail ? (() => { throw new Error("denied"); })() : items.get(k) ?? null),
    setItem: (k: string, v: string) => { if (fail) throw new Error("denied"); items.set(k, v); },
    removeItem: (k: string) => { items.delete(k); },
  };
  return items;
};
const at = (hash: string) => {
  const replaced: string[] = [];
  g.location = { hash, pathname: "/", search: "?x=1" };
  g.history = { replaceState: (_: unknown, __: string, url: string) => replaced.push(url) };
  return replaced;
};
const overview = { ok: true, ts: 1, rows: [
  { id: "https://pearlhash.xyz/", name: "PearlHash", solo: false, payouts: [] },
  { id: "https://prl.kryptex.network/", name: "Kryptex", solo: false, payouts: [] }] };

test("delisted view: without a key, nothing changes — no header, no row, no page", () => {
  storage();
  assert.equal(delistedViewKey(), "");
  assert.deepEqual(delistedViewHeaders(), {});
  assert.deepEqual(overviewShown(overview as never).rows.map((r) => r.name), ["Kryptex"]);
  assert.equal(parsePoolCostRoute("#pools/real-cost/pearlhash"), null);
  // No storage at all (a test runner, a refused one) reads as no key.
  delete g.localStorage;
  assert.equal(delistedViewKey(), "");
  storage(true);
  assert.equal(delistedViewKey(), "");
});

test("delisted view: a #delisted=… link keeps its key, opens the pool list and sends the key; =off forgets it", () => {
  const items = storage();
  const replaced = at("#delisted=Abc_123-xyz");
  assert.equal(adoptDelistedViewLink(), true);
  assert.deepEqual(replaced, ["/?x=1#pools"]);
  assert.equal(items.get("pearlhub.delistedView"), "Abc_123-xyz");
  assert.deepEqual(delistedViewHeaders(), { "X-Delisted-View": "Abc_123-xyz" });
  // The Worker decides what the reply holds: the browser shows what it got, the delisted row included.
  assert.deepEqual(overviewShown(overview as never).rows.map((r) => r.name), ["PearlHash", "Kryptex"]);
  assert.deepEqual(withoutDelisted(overview as never).rows.map((r) => r.name), ["Kryptex"]);
  assert.deepEqual(parsePoolCostRoute("#pools/real-cost/pearlhash?scheme=PROP"), { slug: "pearlhash", scheme: "PROP", tier: null });
  at("#delisted=off");
  assert.equal(adoptDelistedViewLink(), true);
  assert.equal(items.has("pearlhub.delistedView"), false);
  assert.equal(parsePoolCostRoute("#pools/real-cost/pearlhash"), null);
});

test("delisted view: other addresses are left alone; a key that isn't one is not kept", () => {
  const items = storage();
  for (const hash of ["#pools", "#pools/real-cost/lucky", "#delisted", "#delisted=a b", "#delisted=<x>", `#delisted=${"k".repeat(201)}`]) {
    const replaced = at(hash);
    assert.equal(adoptDelistedViewLink(), false, hash);
    assert.deepEqual(replaced, [], hash);
  }
  assert.equal(items.size, 0);
  // Storage refused: the link still lands on the pool list, nothing kept.
  storage(true);
  const replaced = at("#delisted=abc");
  assert.equal(adoptDelistedViewLink(), true);
  assert.deepEqual(replaced, ["/?x=1#pools"]);
  assert.equal(delistedViewKey(), "");
});
