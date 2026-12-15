import { test } from "node:test";
import assert from "node:assert/strict";
import {
  combinedPoolFeePercent,
  isPoolEmbed,
  parseEmbedAppearance,
  parseEmbedLang,
  parseEmbedPalette,
  parseEmbedTheme,
  postPoolRoute,
  postPoolsRefreshed,
  postUsePoolFee,
  type UsePoolFeeMessage,
} from "../src/pool-embed.ts";

test("pool embed mode activates only for ?embed=pools", () => {
  assert.equal(isPoolEmbed(""), false);
  assert.equal(isPoolEmbed("?client=apple"), false);
  assert.equal(isPoolEmbed("?embed=wallet"), false);
  assert.equal(isPoolEmbed("?embed=pools"), true);
  assert.equal(isPoolEmbed("?client=apple&embed=pools&lang=zh-Hans&theme=dark&palette=mono"), true);
});

test("embed appearance parser validates lang, theme, and palette", () => {
  assert.deepEqual(
    parseEmbedAppearance("?embed=pools&lang=zh-Hans&theme=dark&palette=mono"),
    { lang: "zh-Hans", theme: "dark", palette: "mono" },
  );
  assert.deepEqual(
    parseEmbedAppearance("?embed=pools&lang=zh-TW&theme=light&palette=classic"),
    { lang: "zh-Hant", theme: "light", palette: "classic" },
  );
  assert.deepEqual(
    parseEmbedAppearance("?embed=pools&lang=pt-PT&theme=bogus&palette=weird"),
    { lang: "pt-BR" },
  );
  assert.deepEqual(parseEmbedAppearance("?embed=pools"), {});
  assert.equal(parseEmbedLang(""), undefined);
  assert.equal(parseEmbedLang(null), undefined);
  assert.equal(parseEmbedTheme("system"), "system");
  assert.equal(parseEmbedPalette("mono"), "mono");
  assert.equal(parseEmbedPalette("other"), undefined);
});

test("combinedPoolFeePercent multiplies pool fee and dev fee", () => {
  assert.equal(combinedPoolFeePercent(1, null), 1);
  assert.equal(combinedPoolFeePercent(2.86, 0), 2.86);
  assert.equal(combinedPoolFeePercent(1, 2), 2.98);
  assert.equal(combinedPoolFeePercent(null, 2), null);
  assert.equal(combinedPoolFeePercent(-1, 0), null);
  assert.equal(combinedPoolFeePercent(101, 0), null);
});

test("WebKit message bridge forwards fee, refresh, and route notifications", () => {
  const sentFees: UsePoolFeeMessage[] = [];
  const refreshed: { ok: boolean }[] = [];
  const routes: { detail: boolean }[] = [];
  const bridge = {
    messageHandlers: {
      usePoolFee: { postMessage: (m: UsePoolFeeMessage) => void sentFees.push(m) },
      poolsRefreshed: { postMessage: (m: { ok: boolean }) => void refreshed.push(m) },
      poolRoute: { postMessage: (m: { detail: boolean }) => void routes.push(m) },
    },
  };
  assert.equal(postUsePoolFee("Kryptex", 2.86, null, bridge), true);
  assert.deepEqual(sentFees, [{ pool: "Kryptex", fee: 2.86, rawFee: 2.86, devFee: null }]);
  assert.equal(postUsePoolFee("Kryptex", 2.86, null, undefined), false);

  postPoolsRefreshed(true, bridge);
  postPoolRoute(true, bridge);
  assert.deepEqual(refreshed, [{ ok: true }]);
  assert.deepEqual(routes, [{ detail: true }]);
});
