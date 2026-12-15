// Built-ins the Android app adds on a System WebView older than they are (old-webview.ts): each one, installed
// where it is missing, behaves like the native one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installOldWebViewSupport } from "../src/old-webview.ts";

const typedProto = Object.getPrototypeOf(Int8Array.prototype);
const natives = [
  [String.prototype, "replaceAll"], [Array.prototype, "at"], [String.prototype, "at"], [typedProto, "at"], [Object, "hasOwn"],
  [AbortSignal, "timeout"], [AbortSignal, "any"], [Object.getPrototypeOf(crypto), "randomUUID"],
] as const;

function withoutNatives(run: () => Promise<void> | void) {
  const saved = natives.map(([target, name]) => [target, name, Object.getOwnPropertyDescriptor(target, name)] as const);
  return async () => {
    for (const [target, name] of saved) delete (target as Record<string, unknown>)[name];
    try {
      for (const [target, name] of natives) assert.equal(name in target, false, `${name} still present`);
      installOldWebViewSupport();
      await run();
    } finally {
      for (const [target, name, descriptor] of saved) {
        delete (target as Record<string, unknown>)[name];
        if (descriptor) Object.defineProperty(target, name, descriptor);
      }
      delete (crypto as unknown as Record<string, unknown>).randomUUID;
    }
  };
}

test("replaceAll", withoutNatives(() => {
  assert.equal("a.b.c".replaceAll(".", "-"), "a-b-c");
  assert.equal("x+y+z".replaceAll("+", "$&$&"), "x++y++z");
  assert.equal("aXbX".replaceAll("X", (m: string, i: number) => `${m.toLowerCase()}${i}`), "ax1bx3");
  assert.equal("a1b2".replaceAll(/\d/g, "#"), "a#b#");
  assert.throws(() => "a1".replaceAll(/\d/, "#"), TypeError);
  assert.equal("none".replaceAll("q", "z"), "none");
}));

test("at, hasOwn", withoutNatives(() => {
  const list = [1, 2, 3];
  assert.equal(list.at(-1), 3);
  assert.equal(list.at(0), 1);
  assert.equal(list.at(1.7), 2);
  assert.equal(list.at(3), undefined);
  assert.equal(list.at(-4), undefined);
  assert.equal([].at(-1), undefined);
  assert.equal("abc".at(-1), "c");
  assert.equal(new Uint8Array([7, 8]).at(-1), 8);
  assert.equal(Object.keys(Array.prototype).includes("at"), false);
  assert.equal(Object.hasOwn({ a: undefined }, "a"), true);
  assert.equal(Object.hasOwn({}, "toString"), false);
}));

test("AbortSignal.timeout and AbortSignal.any", withoutNatives(async () => {
  const timeout = AbortSignal.timeout(10);
  assert.equal(timeout.aborted, false);
  await new Promise((resolve) => timeout.addEventListener("abort", resolve));
  assert.equal(timeout.reason.name, "TimeoutError");

  const a = new AbortController(), b = new AbortController();
  const either = AbortSignal.any([a.signal, b.signal]);
  assert.equal(either.aborted, false);
  b.abort("b");
  assert.equal(either.aborted, true);
  assert.equal(either.reason, "b");
  const done = new AbortController();
  done.abort("first");
  assert.equal(AbortSignal.any([new AbortController().signal, done.signal]).reason, "first");
}));

test("crypto.randomUUID", withoutNatives(() => {
  const ids = new Set(Array.from({ length: 50 }, () => crypto.randomUUID()));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
}));
