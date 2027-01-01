import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";

process.env.PAYLOAD_SIGNING_SECRET = "unit-test-secret";
const s = await import("../../src/services/signature.service.js");

const batch = { clientBatchId: "b1", tagCode: "TAG-1", grossWeight: 10, netWeight: 9, qualityGrade: "FINE", pluckedAt: "2026-07-23T07:30:00.000Z" };
const sign = (user: number, message: string) => crypto.createHmac("sha256", s.deviceKey(user)).update(message).digest("hex");

test("tampering or using another grower's key fails", () => {
  const message = s.canonicalBatch(1, batch);
  assert.ok(s.verifyBatch(1, message, sign(1, message)));
  assert.ok(!s.verifyBatch(1, s.canonicalBatch(1, { ...batch, netWeight: 10 }), sign(1, message)));
  assert.ok(!s.verifyBatch(2, message, sign(1, message)));
});

test("trip QR round trip and tamper detection", () => {
  const qr = s.createTripQr(42);
  assert.equal(s.readTripQr(qr), 42);
  assert.throws(() => s.readTripQr(qr.slice(0, -1) + (qr.endsWith("0") ? "1" : "0")));
  assert.throws(() => s.readTripQr(`${qr}.x`));
});
