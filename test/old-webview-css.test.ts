// CSS fallbacks for an old System WebView in the Android build (scripts/old-webview-css.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import postcss from "postcss";
import { oldWebViewCss, withoutColorMix } from "../scripts/old-webview-css.mjs";

const run = async (css: string) => (await postcss([oldWebViewCss()]).process(css, { from: undefined })).css;

test("a dynamic viewport unit gets a vh declaration in front of it", async () => {
  assert.equal(await run(".a{height:100dvh}"), ".a{height:100vh;height:100dvh}");
  assert.equal(await run(".b{max-height:calc(100svh - 24px);color:red}"), ".b{max-height:calc(100vh - 24px);max-height:calc(100svh - 24px);color:red}");
  assert.equal(await run(".c{height:100vh;height:100dvh}"), ".c{height:100vh;height:100dvh}");
  assert.equal(await run(".d{width:100vw}"), ".d{width:100vw}");
});

test("with var(), the new value moves behind @supports in the same place", async () => {
  assert.equal(
    await run("@media (max-width:640px){.w{height:calc(100dvh - var(--nav, 72px));border:0}.x{color:red}}"),
    "@media (max-width:640px){.w{height:calc(100vh - var(--nav, 72px));border:0}@supports (height: 1dvh){.w{height:calc(100dvh - var(--nav, 72px))}}.x{color:red}}",
  );
});

test("color-mix() falls back to its last colour", async () => {
  assert.equal(withoutColorMix("color-mix(in srgb, var(--blue) 18%, var(--line))"), "var(--line)");
  assert.equal(withoutColorMix("0 0 0 3px color-mix(in srgb, var(--live) 18%, transparent)"), "0 0 0 3px transparent");
  assert.equal(
    withoutColorMix("linear-gradient(105deg, color-mix(in srgb, var(--blue) 5%, var(--surface)), var(--surface) 75%)"),
    "linear-gradient(105deg, var(--surface), var(--surface) 75%)",
  );
  assert.equal(withoutColorMix("color-mix(in srgb, red, color-mix(in srgb, blue, white 40%) 60%)"), "white");
  assert.equal(
    await run(".s{background:color-mix(in srgb, var(--green) 10%, var(--surface))}"),
    ".s{background:var(--surface)}@supports (color: color-mix(in srgb, red, blue)){.s{background:color-mix(in srgb, var(--green) 10%, var(--surface))}}",
  );
  assert.equal(
    await run(".p{--accent:color-mix(in srgb, #fff 80%, black)}"),
    ".p{--accent:black}@supports (color: color-mix(in srgb, red, blue)){.p{--accent:color-mix(in srgb, #fff 80%, black)}}",
  );
});

test("a max-width container query is repeated as a media query where container queries are missing", async () => {
  assert.equal(
    await run("@container (max-width: 720px){.a{display:none}}"),
    "@container (max-width: 720px){.a{display:none}}@supports not (container-type: inline-size){@media (max-width: 720px){.a{display:none}}}",
  );
  assert.equal(
    await run("@container fleet-sum (max-width: 500px){.b{gap:0}}"),
    "@container fleet-sum (max-width: 500px){.b{gap:0}}@supports not (container-type: inline-size){@media (max-width: 500px){.b{gap:0}}}",
  );
  for (const css of ["@container (min-width: 600px){.c{color:red}}", "@container fleet-sum (min-width: 820px){.d{color:red}}"]) assert.equal(await run(css), css);
});
