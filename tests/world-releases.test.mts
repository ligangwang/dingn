import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleWorld, worldRoutes } from "../scripts/world-releases.mts";
import {
  createKey,
  createAdminKey,
  revokeAdminKey,
} from "../scripts/upload-keys.mjs";

test("asset releases require distinct Dingn upload and review keys and exact bytes", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "world-release-"));
  process.env.GAMES_LOCAL_DIR = dir;
  t.after(async () => {
    delete process.env.GAMES_LOCAL_DIR;
    await rm(dir, { recursive: true, force: true });
  });
  const upload = await createKey("creator", "test"),
    review = await createAdminKey("reviewer", "test");
  const users = {
    getUser: async (uid: string) => ({
      customClaims: {
        roles: [uid === "reviewer" ? "administrator" : "developer"],
      },
    }),
  };
  let channel = { live: "1.1.0", versions: {} as Record<string, string> },
    generation = 0;
  const server = createServer(
    (req, res) =>
      void handleWorld(req, res, req.url!, users, {
        read: async () => ({ channel, generation }),
        saveModule: async () => {},
        saveIndex: async (next, gen) => {
          assert.equal(gen, generation++);
          channel = next;
        },
      }),
  ).listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const post = async (i: number, key: string, body: object) =>
    fetch("http://127.0.0.1:" + address.port + worldRoutes[i], {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const file = (version: string, extra = "") => {
    const source =
      'export const version = "' +
      version +
      '"; export const api = 1; export function createPeople(){}' +
      extra;
    return {
      module: "people",
      version,
      source,
      sha256: createHash("sha256").update(source).digest("hex"),
    };
  };
  const first = file("1.2.0");
  const uploadFile = (data: object) => post(0, upload.key, data);
  const approve = (data: object) =>
    post(1, review.key, { ...data, uploadedBy: "creator" });
  assert.equal((await post(0, review.key, first)).status, 401);
  assert.equal((await post(1, upload.key, first)).status, 401);
  assert.equal(
    (await uploadFile({ ...first, source: "tampered" })).status,
    400,
  );
  assert.equal((await uploadFile(file("1.1.0"))).status, 409);
  assert.equal((await uploadFile(first)).status, 200);
  assert.equal(channel.live, "1.1.0");
  assert.equal((await approve(file("1.2.0", " "))).status, 409);
  assert.equal((await approve(first)).status, 200);
  assert.equal(channel.versions[first.version], first.sha256);
  assert.equal((await approve(first)).status, 200);
  assert.equal(generation, 1);
  for (const changed of [file("1.2.0", " "), file("1.1.9")]) {
    assert.equal((await uploadFile(changed)).status, 200);
    assert.equal((await approve(changed)).status, 409);
  }
  await revokeAdminKey("reviewer", review.key.split(".")[2]);
  assert.equal((await approve(first)).status, 401);
  assert.equal(channel.live, "1.2.0");
});
