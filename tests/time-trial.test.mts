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
    seed: "golden-gate-720-grip",
    score: 999_876_995,
  });
  assert.ok(race);
  assert.equal(scoreText(race), "2:03.005");
  assert.equal(scoreText(race, "ar"), "2:03.005");
  assert.match(challengeText(race, "Scenic Sprint").title, /2:03\.005/);
  assert.equal(scoreText({ ...race, score: race.score + 1 }), "2:03.004");
  assert.equal(scoreText({ ...race, mode: "level", score: 15 }), "15 points");
});
