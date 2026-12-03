// node public/shared/rounds.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import { participantNumber, roundExpId, resolveExperiment } from "./rounds.js";

const all = JSON.parse(fs.readFileSync(new URL("../../server/experiments.json", import.meta.url), "utf8"));
const g = all.tenki;

assert.equal(participantNumber("P07"), 7);
assert.equal(participantNumber("12"), 12);
assert.equal(participantNumber("P07a"), null);
assert.equal(participantNumber("abc"), null);

// odd numbers read 2025 first, even numbers 2026 first; each participant reads both texts once
assert.equal(roundExpId("tenki", g, "P01", 1), "tenki-1-kyotsu2025");
assert.equal(roundExpId("tenki", g, "P01", 2), "tenki-2-kyotsu2026");
assert.equal(roundExpId("tenki", g, "P02", 1), "tenki-1-kyotsu2026");
assert.equal(roundExpId("tenki", g, "P02", 2), "tenki-2-kyotsu2025");
assert.equal(roundExpId("tenki", g, "P00", 1), "tenki-1-kyotsu2026"); // 0 is even
assert.equal(roundExpId("tenki", g, "Pxx", 1), null);
assert.equal(roundExpId("tenki", g, "P01", 3), null);
assert.equal(roundExpId("demo-ja", all["demo-ja"], "P01", 1), null);
for (const pid of ["P01", "P02"]) {
  const texts = [1, 2].map((r) => resolveExperiment(all, roundExpId("tenki", g, pid, r)).text);
  assert.notEqual(texts[0], texts[1]);
}

const e = resolveExperiment(all, "tenki-2-kyotsu2025");
assert.equal(e.text, all.kyotsu2025.text);
assert.equal(e.round, 2);
assert.equal(e.orderOf, "even");
assert.equal(e.limitMin, 20);
assert.equal(resolveExperiment(all, "demo-ja"), all["demo-ja"]);
assert.equal(resolveExperiment(all, "tenki-3-kyotsu2025"), null);
assert.equal(resolveExperiment(all, "tenki-1-demo"), null);
assert.equal(resolveExperiment(all, "nope-1-kyotsu2025"), null);
assert.equal(resolveExperiment(all, "tenki-1-kyotsu2026").orderOf, "even");
assert.equal(resolveExperiment(all, "tenki-1-kyotsu2025").orderOf, "odd");
console.log("rounds ok");
