import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { driveFiles } from "../src/lib/drive-cache";

test("Drive cache reuses only matching versions and verified models", async (t) => {
  const stores = new Map<string, Map<string, Response>>();
  const calls: string[] = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: {
      keys: async () => [...stores.keys()],
      delete: async (k: string) => stores.delete(k),
      open: async (k: string) => {
        if (!stores.has(k)) stores.set(k, new Map());
        const store = stores.get(k)!;
        return {
          match: async (url: string) => store.get(url)?.clone(),
          put: async (url: string, res: Response) => store.set(url, res),
        };
      },
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "caches", original);
    else Reflect.deleteProperty(globalThis, "caches");
  });
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return new Response("published");
  });
  const first = driveFiles("1.14.0", false);
  await Promise.all([first("main.js"), first("main.js")]);
  const again = driveFiles("1.14.0", false);
  assert.equal(new TextDecoder().decode(await again("main.js")), "published");
  assert.deepEqual(calls, ["/g/dingndrive/1.14.0/main.js"]);
  const next = driveFiles("1.14.1", false);
  await next("main.js");
  assert.equal(calls[1], "/g/dingndrive/1.14.1/main.js");
  assert.equal(stores.size, 1);
  await driveFiles("1.14.0", true)("main.js");
  await next("main.js");
  assert.equal(calls.length, 3);
  for (const invalid of [
    "../account",
    "/api/games",
    "https://example.org/main.js",
    "world/../../main.js",
    "https://assets.dingn.com/sdk/world/models/latest.json",
  ])
    await assert.rejects(next(invalid));
  assert.equal(calls.length, 3);
  const model = "https://assets.dingn.com/sdk/world/models/";
  const hash = createHash("sha256").update("published").digest("hex");
  await next(model + hash + ".glb");
  await next(model + hash + ".glb");
  assert.equal(calls.length, 4);
  await assert.rejects(next(model + "f".repeat(64) + ".glb"));
  await assert.rejects(next(model + "f".repeat(64) + ".glb"));
  assert.equal(calls.length, 6);
  Reflect.deleteProperty(globalThis, "caches");
  await driveFiles("1.14.1", false)("road.bin");
  assert.equal(calls.at(-1), "/g/dingndrive/1.14.1/road.bin");
});
