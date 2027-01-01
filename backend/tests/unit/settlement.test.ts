import test from "node:test";
import assert from "node:assert/strict";
import { calculateSettlement, weightedPluckTime } from "../../src/services/settlement.math.js";

const batch = (userId: number, acceptedWeightKg: number, qualityMultiplier = 1) =>
  ({ userId, acceptedWeightKg, qualityMultiplier });

test("PRD example: 98.5 kg and 201.5 kg at Rs 20 with Rs 600 freight", () => {
  const r = calculateSettlement([batch(1, 98.5), batch(2, 201.5)], 2000, 60000, 150);
  assert.equal(r.invoiceTotalPaise, 660000);
  assert.equal(r.platformFeePaise, 9000);
  assert.deepEqual(r.growerShares, [{ userId: 1, amountPaise: 194045 }, { userId: 2, amountPaise: 396955 }]);
});

test("shares plus fee always equal the leaf value", () => {
  for (let i = 1; i <= 500; i++) {
    const r = calculateSettlement([batch(1, i / 7), batch(2, 33.33), batch(3, 0.01 * i, 0.8765)], 1999, 0, 150);
    const paid = r.growerShares.reduce((a, s) => a + s.amountPaise, 0);
    assert.equal(paid + r.platformFeePaise, r.leafValuePaise);
  }
});

test("batches of one grower merge; fully rejected leaf pays nothing", () => {
  assert.equal(calculateSettlement([batch(1, 10), batch(1, 5)], 1000, 0, 0).growerShares[0]?.amountPaise, 15000);
  assert.equal(calculateSettlement([batch(1, 0)], 1000, 500, 150).invoiceTotalPaise, 500);
});

test("weighted plucking time", () => {
  const at = (h: string) => new Date(`2026-07-23T${h}Z`);
  const t = weightedPluckTime([{ weightKg: 98.5, pluckedAt: at("07:30:00") }, { weightKg: 201.5, pluckedAt: at("08:15:00") }]);
  assert.equal(t.toISOString(), "2026-07-23T08:00:13.500Z");
  assert.throws(() => weightedPluckTime([]));
});
