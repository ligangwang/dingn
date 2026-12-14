import { test } from "node:test";
import assert from "node:assert/strict";
import { driveVideoType } from "../src/lib/drive-video";

test("Scenic Sprint downloads accept only a matching video blob", async () => {
  const game = "scenicsprint";
  const mp4 = new Blob(["\0\0\0 ftypisom00000000"], { type: "video/mp4" });
  const webm = new Blob([new Uint8Array([26, 69, 223, 163]), "000000000000"], {
    type: "video/webm",
  });
  assert.equal(await driveVideoType(game, mp4), "mp4");
  assert.equal(await driveVideoType(game, webm), "webm");
  assert.equal(await driveVideoType("other", mp4), null);
  assert.equal(
    await driveVideoType(game, new Blob([mp4], { type: "video/webm" })),
    null,
  );
  assert.equal(
    await driveVideoType(
      game,
      new Blob(["<html>123456789</html>"], { type: "video/mp4" }),
    ),
    null,
  );
  assert.equal(
    await driveVideoType(game, "https://example.org/movie.mp4"),
    null,
  );
});
