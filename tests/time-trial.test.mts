import { test } from "node:test";
import assert from "node:assert/strict";
import {
  challengeText,
  scoreText,
  validChallenge,
} from "../src/data/challenge.mjs";

test("time trial links display the original time with millisecond precision", () => {
  const race = validChallenge({
    mode: "time-trial-ms",
    unit: "points",
    seed: "conzelman-golden-gate-presidio-720-grip",
    score: 999_876_995,
  });
  assert.ok(race);
  assert.equal(scoreText(race), "2:03.005");
  assert.equal(scoreText(race, "ar"), "2:03.005");
  assert.match(challengeText(race, "Dingn Drive").title, /2:03\.005.*Dingn Drive.*Scenic Sprint/);
  assert.equal(scoreText({ ...race, score: race.score + 1 }), "2:03.004");
  assert.equal(scoreText({ ...race, mode: "level", score: 15 }), "15 points");
});

test("route seeds accept up to 64 safe characters", () => {
  const trial = { mode: "time-trial-ms", unit: "points", score: 12 };
  for (const n of [1, 32, 33, 39, 64]) {
    const seed = "a".repeat(n);
    assert.equal(validChallenge({ ...trial, seed })?.seed, seed);
  }
  for (const seed of ["", "b".repeat(65), "a/b", "a b", "a?b"])
    assert.equal(validChallenge({ ...trial, seed }), null);
});
