import test from "node:test";
import assert from "node:assert/strict";
import { reportPreference } from "../scripts/world-preference.mts";

test("World only receives a boolean preference, including existing opt-outs and live changes", (t) => {
  const key = "dingn.analytics-consent.v1";
  let saved: string | null = "denied";
  let change = () => {};
  const messages: unknown[] = [];
  const doc = { cookie: "" };
  const globals = {
    window: {
      parent: {
        postMessage: (data: unknown, to: string) => {
          assert.equal(to, "https://assets.dingn.com");
          messages.push(data);
        },
      },
      addEventListener: (name: string, fn: () => void) => {
        if (name === "storage") change = fn;
      },
    },
    localStorage: {
      getItem: (k: string) => {
        assert.equal(k, key);
        if (saved === "blocked") throw Error();
        return saved;
      },
    },
    document: doc,
  };
  for (const [name, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  reportPreference();
  saved = null;
  change();
  saved = "blocked";
  change();
  saved = null;
  doc.cookie = key + "=denied";
  change();
  assert.deepEqual(
    messages,
    [false, true, false, false].map((allowed) => ({ type: key, allowed })),
  );
});
