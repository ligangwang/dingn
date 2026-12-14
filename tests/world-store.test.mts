import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  worldCheckout,
  worldDownload,
  worldReceipt,
} from "../scripts/world-store.mts";
import { fulfill, createBillingHandler } from "../scripts/billing.mjs";

const zip = Buffer.from("private fixture"),
  hash = createHash("sha256").update(zip).digest("hex");
const data = {
  termsVersion: "world-v1",
  studio: { van: hash },
  products: ["van", "runner", "tree"].map((id) => ({
    id,
    title: id,
    hash,
    price: 199,
  })),
  sets: [
    { ids: ["van", "runner"], discount: 20 },
    { ids: ["runner", "tree"], discount: 30 },
  ],
};
const bag = {
  ids: ["van", "runner", "tree"],
  total: 438,
  accepted: "world-v1",
  immediate: true,
};
function fixture() {
  process.env.STRIPE_WEBHOOK_SECRET = "test";
  const docs = new Map(),
    sessions = new Map(),
    calls: string[] = [];
  const db = {
    doc: (path: string) => ({
      path,
      get: async () => ({ data: () => structuredClone(docs.get(path)) }),
      update: async (v: object) => docs.set(path, { ...docs.get(path), ...v }),
    }),
    runTransaction: async (fn: any) =>
      fn({
        get: (ref: any) => ref.get(),
        set: (ref: any, d: object) => docs.set(ref.path, d),
        update: (ref: any, d: object) => ref.update(d),
      }),
  };
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: any, opt: any) => {
          calls.push(opt.idempotencyKey);
          const s = {
            ...params,
            requestItems: params.line_items,
            id: "cs",
            url: "https://checkout.stripe.com/c/pay",
            payment_status: "paid",
            payment_intent: "pi",
            currency: "usd",
            amount_total: 438,
            line_items: {
              data: [{ quantity: 1, price: { unit_amount: 438 } }],
            },
          };
          sessions.set("cs", s);
          return s;
        },
        retrieve: async () => sessions.get("cs"),
      },
    },
    paymentIntents: {
      retrieve: async () => ({
        id: "pi",
        metadata: sessions.get("cs").metadata,
      }),
    },
  };
  const deps: any = {
    db,
    stripe,
    auth: {
      verifyIdToken: async (token: string) => {
        assert.equal(token, "fresh");
        return { uid: "alice", name: "Alice" };
      },
    },
    worldFile: async (key: string) =>
      key === "v1.json" ? Buffer.from(JSON.stringify(data)) : zip,
  };
  const event = (type: string) =>
    fulfill(deps, {
      type,
      data: { object: { id: "cs", payment_intent: "pi" } },
    });
  return { deps, calls, sessions, event };
}
test("only paid, live, owned receipts expose discounted item amounts", async () => {
  for (const live of [false, true]) {
    const { deps, sessions, event } = fixture();
    const { orderId } = await worldCheckout(deps, "alice", bag);
    const receipt = async (uid = "alice") =>
      worldReceipt(
        deps.db,
        uid,
        (await deps.db.doc("worldLibrary/alice").get()).data(),
        orderId,
      );
    sessions.get("cs").livemode = live;
    assert.equal(await receipt(), undefined);
    await event("checkout.session.completed");
    assert.equal(await receipt("bob"), undefined);
    const actual = await receipt();
    if (live)
      assert.deepEqual(actual, {
        id: orderId,
        total: 438,
        lines: [
          { id: "van", price: 199, net: 159 },
          { id: "runner", price: 199, net: 139 },
          { id: "tree", price: 199, net: 140 },
        ],
      });
    else assert.equal(actual, undefined);
    await event("charge.refunded");
    assert.equal(await receipt(), undefined);
  }
});

test("server checks license, owned items, overlapping discounts and Stripe receipts before private delivery", async () => {
  const { deps, calls, sessions, event } = fixture();
  for (const bad of [
    { accepted: "" },
    { immediate: false },
    { total: 1 },
    { ids: ["other"] },
    { ids: ["tree", "tree"] },
  ])
    await assert.rejects(worldCheckout(deps, "alice", { ...bag, ...bad }));
  await worldCheckout(deps, "alice", bag);
  await worldCheckout(deps, "alice", bag);
  assert.equal(calls[0], calls[1]);
  await assert.rejects(worldDownload(deps, "alice", "van"));
  const session = sessions.get("cs");
  session.amount_total = 1;
  await assert.rejects(event("checkout.session.completed"), /payment-mismatch/);
  session.amount_total = 438;
  await event("checkout.session.completed");
  await event("checkout.session.completed");
  assert.deepEqual(await worldDownload(deps, "alice", "van"), zip);
  await assert.rejects(worldDownload(deps, "bob", "van"));
  await assert.rejects(worldCheckout(deps, "alice", bag));
  await event("charge.refunded");
  await event("checkout.session.completed");
  await assert.rejects(worldDownload(deps, "alice", "van"));
});
test("only the marketplace origin may read a verified Dingn session, without exposing the token", async (t) => {
  const { deps } = fixture();
  const server = createServer(createBillingHandler(async () => deps)).listen(
    0,
    "127.0.0.1",
  );
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  const url = "http://127.0.0.1:" + addr.port + "/api/billing/world/me";
  const call = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ id_token: "fresh", refresh_token: "rotated" }),
  );
  const origin = "https://assets.dingn.com";
  const headers = {
    origin,
    "content-type": "application/json",
    "x-dingn-request": "1",
  };
  const options = await call(url, { method: "OPTIONS", headers });
  assert.equal(options.status, 204);
  assert.equal(options.headers.get("Access-Control-Allow-Origin"), origin);
  assert.equal(options.headers.get("Access-Control-Allow-Credentials"), "true");
  const post = (h: Record<string, string>) =>
    call(url, { method: "POST", headers: h, body: "{}" });
  assert.equal((await post(headers)).status, 401);
  const bad = await post({ ...headers, origin: "https://other.dingn.com" });
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.has("Access-Control-Allow-Origin"), false);
  const me = await post({
    ...headers,
    cookie: "dingn-session=test; __Host-dingn-session=test",
  });
  assert.equal(me.status, 200);
  const json = await me.json();
  assert.equal(json.name, "Alice");
  assert.doesNotMatch(JSON.stringify(json), /fresh|rotated|alice/);
});

test("free internal downloads require both a server grant and verified role, and never create Stripe sessions", async (t) => {
  const { deps, calls } = fixture();
  const server = createServer(createBillingHandler(async () => deps)).listen(
    0,
    "127.0.0.1",
  );
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  const url = "http://127.0.0.1:" + addr.port + "/api/billing/world/";
  const call = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ id_token: "fresh", refresh_token: "rotated" }),
  );
  const post = (action: string) =>
    call(url + action, {
      method: "POST",
      headers: {
        origin: "https://assets.dingn.com",
        "content-type": "application/json",
        "x-dingn-request": "1",
        cookie: "dingn-session=test; __Host-dingn-session=test",
      },
      body: JSON.stringify({ ...bag, id: "van", studio: true }),
    });
  deps.auth.verifyIdToken = async () => ({
    uid: "alice",
    roles: ["developer"],
  });
  assert.equal((await post("download")).status, 403);
  await deps.db.doc("worldStudio/alice").update({ internalGames: true });
  const me = await (await post("me")).json();
  assert.equal(me.checkout, false);
  assert.equal(me.studio, true);
  assert.deepEqual(me.owned, ["van"]);
  assert.equal((await post("checkout")).status, 409);
  assert.equal(calls.length, 0);
  assert.deepEqual(
    Buffer.from(await (await post("download")).arrayBuffer()),
    zip,
  );
  deps.auth.verifyIdToken = async () => ({ uid: "alice", roles: ["player"] });
  assert.equal((await post("download")).status, 403);
});

test("a large vehicle bundle uses a short receipt and delivers all individual purchases", async () => {
  const { deps, sessions, event } = fixture();
  const ids = Array.from(
    { length: 100 },
    (_, i) =>
      "car" + String.fromCharCode(97 + Math.floor(i / 10), 97 + (i % 10)),
  );
  const products = ids.map((id) => ({
    id,
    title: "City sedan " + id,
    hash,
    price: 499,
  }));
  deps.worldFile = async (key: string) =>
    key === "v1.json"
      ? Buffer.from(
          JSON.stringify({ ...data, products, sets: [{ ids, discount: 30 }] }),
        )
      : zip;
  const total = 34930;
  await worldCheckout(deps, "alice", { ...bag, ids, total });
  const session = sessions.get("cs");
  const price = session.requestItems[0].price_data;
  assert.equal(price.product_data.name, "Dingn World · 100 game assets");
  assert.equal(price.unit_amount, total);
  session.amount_total = total;
  session.line_items = {
    data: [{ quantity: 1, price: { unit_amount: total } }],
  };
  await event("checkout.session.completed");
  for (const id of ids)
    assert.deepEqual(await worldDownload(deps, "alice", id), zip);
});
