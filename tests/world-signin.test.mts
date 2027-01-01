import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { gameRoutes, handleGameApi } from "../scripts/game-api.mjs";
import { GameError } from "../scripts/game-core.mjs";
import { worldDestination } from "../src/lib/world-signin.ts";

const origin = "https://world.dingn.com";
const path = "/api/world/session";
const signedIn = {
  cookie: "dingn-session=sample; __Host-dingn-session=sample",
};

async function check({
  headers = {},
  method = "POST",
  route = path,
  load = async () => {
    throw new Error("Unexpected account lookup");
  },
  body = "{}",
  getDB,
}: {
  headers?: Record<string, string>;
  method?: string;
  route?: string;
  load?: () => Promise<string>;
  body?: string;
  getDB?: Parameters<typeof handleGameApi>[4];
} = {}) {
  const req = Object.assign(Readable.from([Buffer.from(body)]), {
    method,
    socket: { remoteAddress: "test" },
    headers: {
      origin,
      "x-dingn-request": "1",
      "content-type": "application/json",
      ...headers,
    },
  });
  const result = {
    status: 0,
    headers: {} as Record<string, string>,
    data: null,
  };
  const res = {
    setHeader(k: string, v: string) {
      result.headers[k] = v;
    },
    writeHead(code: number, more: Record<string, string>) {
      result.status = code;
      Object.assign(result.headers, more);
    },
    end(value?: string) {
      if (value) result.data = JSON.parse(value);
    },
  };
  assert.equal(await handleGameApi(req, res, route, load, getDB), true);
  assert.equal(result.headers["Cache-Control"], "no-store");
  assert.equal(result.headers["Set-Cookie"], undefined);
  return result;
}

test("a room can consume only its own short-lived ticket once, without a Dingn cookie", async () => {
  const records = new Map<string, { expires: number }>();
  const db = {
    collection(name: string) {
      assert.equal(name, "worldNameTickets");
      return {
        where: () => ({
          limit: () => ({ get: async () => ({ empty: true }) }),
        }),
        doc(key: string) {
          assert.match(key, /^[a-f0-9]{64}$/);
          return {
            key,
            create: async (value: { expires: number }) => {
              records.set(key, value);
            },
          };
        },
      };
    },
    runTransaction(fn: (tx: unknown) => unknown) {
      return fn({
        get: async ({ key }: { key: string }) => ({
          exists: records.has(key),
          data: () => records.get(key),
        }),
        delete: ({ key }: { key: string }) => records.delete(key),
      });
    },
  };
  const getDB = async () =>
    db as unknown as Awaited<
      ReturnType<NonNullable<Parameters<typeof handleGameApi>[4]>>
    >;
  const connection = randomUUID(),
    nickname = "海风 76";
  const mint = async (id: string) =>
    check({
      getDB,
      headers: signedIn,
      load: async () => nickname,
      body: JSON.stringify({ connection: id }),
    });
  const route = "/api/world/claim";
  const redeem = async (ticket: string, changes = {}) =>
    check({
      getDB,
      route,
      headers: { origin: "", "x-dingn-room": "1" },
      body: JSON.stringify({ connection, nickname, ticket, ...changes }),
    });
  assert.equal((await mint("not-a-connection")).status, 400);
  assert.equal((await check({ route })).status, 403);
  const issued = await mint(connection);
  const { ticket } = issued.data as unknown as { ticket: string };
  assert.match(ticket, /^[\w-]{43}$/);
  assert.deepEqual(issued.data, { nickname, ticket });
  assert.deepEqual(Object.keys([...records.values()][0]), ["expires"]);
  assert.deepEqual((await redeem(ticket, { connection: randomUUID() })).data, {
    verified: false,
  });
  assert.deepEqual((await redeem(ticket, { nickname: "Someone else" })).data, {
    verified: false,
  });
  const result = await redeem(ticket);
  assert.ok(!result.headers["Access-Control-Allow-Origin"]);
  assert.deepEqual(result.data, { verified: true });
  assert.equal(records.size, 0);
  assert.deepEqual((await redeem(ticket)).data, { verified: false });
  const late = (await mint(connection)).data as unknown as { ticket: string };
  for (const record of records.values()) record.expires = Date.now() - 1;
  assert.deepEqual((await redeem(late.ticket)).data, { verified: false });
  assert.equal(records.size, 0);
});

test("World receives only a public game nickname, never a credential or an arbitrary client field", async () => {
  assert.ok(gameRoutes.includes(path));
  const result = await check({
    headers: signedIn,
    body: JSON.stringify({ nickname: "Someone else", uid: "ignored" }),
    load: async () => "  Blue  Moon ",
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, { nickname: "Blue Moon" });
  assert.equal(result.headers["Access-Control-Allow-Origin"], origin);
  assert.equal(result.headers["Access-Control-Allow-Credentials"], "true");
  assert.equal(result.headers.Vary, "Origin");
});

test("no cookie and expired sessions return a guest without rewriting the Dingn session", async () => {
  const guest = await check();
  const expired = await check({
    headers: signedIn,
    load: async () => {
      throw new GameError(401, "signed_out", "Expired");
    },
  });
  for (const result of [guest, expired]) {
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { nickname: null });
  }
});

test("World preflight permits only the scoped POST and leaves private endpoints closed", async () => {
  const method = "OPTIONS";
  const ok = await check({
    method,
    headers: { "access-control-request-method": "POST" },
  });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers["Access-Control-Allow-Methods"], "POST");
  assert.equal(
    ok.headers["Access-Control-Allow-Headers"],
    "Content-Type, X-Dingn-Request",
  );
  assert.equal((await check({ method })).status, 405);
  assert.equal((await check({ method: "GET" })).status, 405);
  for (const headers of [
    { origin: "https://assets.dingn.com" },
    { origin: "" },
    { "x-dingn-request": "" },
    { "content-type": "text/plain" },
    { authorization: "Bearer ignored" },
  ] as Record<string, string>[]) {
    const reply = await check({ headers });
    assert.equal(reply.status, 403);
    if ("origin" in headers)
      assert.ok(!reply.headers["Access-Control-Allow-Origin"]);
  }
  const account = await check({ route: "/api/me" });
  assert.equal(account.status, 403);
  assert.ok(!account.headers["Access-Control-Allow-Origin"]);
});

test("sign-in returns to the localized globe or a known city and preserves the separate store flow", () => {
  const dest = (q: string) => worldDestination(new URLSearchParams(q), "zh-CN");
  for (const city of ["nyc", "sf", "shanghai"]) {
    assert.equal(
      dest("world=play&city=" + city + "&next=/account/"),
      origin + "/" + city + "/?lang=zh-CN",
    );
  }
  for (const query of [
    "",
    "&city=//other.example",
    "&city=sf%2Fdrive",
    "&city=constructor",
  ]) {
    assert.equal(dest("world=play" + query), origin + "/?lang=zh-CN");
  }
  assert.equal(dest("world=1"), "https://assets.dingn.com/?signed-in=1");
  assert.equal(dest("next=/account/"), null);
});
