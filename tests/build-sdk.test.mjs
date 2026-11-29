import "./kingdom-rules.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import { buildSdk, buildSharedEngines, zip } from "../scripts/build-sdk.mjs";
import { ENGINE_RELEASES, engineUrl } from "../scripts/game-engines.mjs";
import { LOCALES } from "../src/data/locales.gen.mjs";
import { copy } from "../packages/game-sdk/starter/copy.mjs";

const repo = path.resolve(import.meta.dirname, "..");

/** Reads a stored (uncompressed) zip through its central directory. */
function unzip(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, "has an end of central directory record");
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const files = {};
  for (let i = 0; i < count; i++) {
    assert.equal(buffer.readUInt32LE(at), 0x02014b50);
    const crc = buffer.readUInt32LE(at + 16);
    const size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const offset = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    assert.equal(buffer.readUInt32LE(offset), 0x04034b50);
    const start = offset + 30 + buffer.readUInt16LE(offset + 26);
    const data = buffer.subarray(start, start + size);
    assert.equal(crc32(data), crc, `${name} checksum`);
    files[name] = data.toString("utf8");
    at += 46 + nameLength;
  }
  return files;
}

test("zip() writes an archive that reads back unchanged", () => {
  const files = { "a/one.txt": "hello", "a/二.txt": "你好" };
  assert.deepEqual(unzip(zip(files)), files);
  // The same input always gives the same bytes, so builds are repeatable.
  assert.deepEqual(zip(files), zip(files));
});

test("the website copies exact, versioned engine releases and licenses", async () => {
  const out = await mkdtemp(path.join(tmpdir(), "dingn-engines-"));
  try {
    buildSharedEngines(repo, out);
    for (const { name, version, alias, entry, files } of ENGINE_RELEASES) {
      assert.equal(
        engineUrl(name, version),
        `/sdk/engines/${name}/${version}/${entry}`,
      );
      for (const [file, upstream] of Object.entries(files)) {
        assert.deepEqual(
          await readFile(path.join(out, name, version, file)),
          await readFile(path.join(repo, "node_modules", alias, upstream)),
        );
      }
    }
    assert.throws(
      () => engineUrl("three", "latest"),
      /Unknown dingn engine version/,
    );
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test("the website serves the SDK, its types and the starter game", async () => {
  const out = await mkdtemp(path.join(tmpdir(), "dingn-sdk-"));
  try {
    buildSdk(repo, out);
    const sdk = path.join(repo, "packages", "game-sdk");
    for (const name of ["dingn-sdk.js", "dingn-sdk.d.ts"])
      assert.equal(
        await readFile(path.join(out, name), "utf8"),
        await readFile(path.join(sdk, name), "utf8"),
      );
    const starter = unzip(await readFile(path.join(out, "starter.zip")));
    assert.deepEqual(Object.keys(starter).sort(), [
      "dingn-starter/.gitattributes",
      "dingn-starter/.github/workflows/release.yml",
      "dingn-starter/README.md",
      "dingn-starter/copy.mjs",
      "dingn-starter/cover.png",
      "dingn-starter/game.json",
      "dingn-starter/index.html",
      "dingn-starter/main.js",
      "dingn-starter/scripts/publish.mjs",
      "dingn-starter/style.css",
      "dingn-starter/test/game.test.mjs",
    ]);
    // The starter loads the SDK from the address the website serves it at.
    assert.match(
      starter["dingn-starter/main.js"],
      /from "https:\/\/dingn\.com\/sdk\/v1\/dingn-sdk\.js"/,
    );
    const workflow = starter["dingn-starter/.github/workflows/release.yml"];
    const publisher = starter["dingn-starter/scripts/publish.mjs"];
    assert.match(workflow, /secrets\.DINGN_UPLOAD_KEY/);
    assert.match(publisher, /\/api\/developer\/games\/upload/);
    assert.doesNotMatch(
      workflow + publisher,
      /DINGN_REVIEW_KEY|\/api\/admin\/games/,
    );
    const manifest = JSON.parse(starter["dingn-starter/game.json"]);
    const { validateManifest } = await import("../scripts/game-registry.mjs");
    const validated = validateManifest(manifest);
    assert.equal(validated.id, "mygame");
    assert.deepEqual(
      [...validated.languages].sort(),
      LOCALES.map(({ lang }) => lang).sort(),
    );
    assert.deepEqual(Object.keys(copy).sort(), [...validated.languages].sort());
    for (const lang of validated.languages) {
      assert.deepEqual(
        Object.keys(copy[lang]).sort(),
        Object.keys(copy.en).sort(),
      );
      const key = lang === "zh-CN" ? "zh" : lang;
      assert.ok(validated.title[key], lang);
      assert.ok(validated.description[key], lang);
    }
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
