import crypto from "crypto";
import { ApiError } from "../utilities/ApiError.util.js";

const secret = (): string => {
  const value = process.env.PAYLOAD_SIGNING_SECRET;
  if (!value) throw new ApiError(503, "Payload signing is not configured");
  return value;
};

const hmac = (key: string, message: string): string =>
  crypto.createHmac("sha256", key).update(message).digest("hex");

export const safeEqual = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Each grower gets their own key, so a leaked phone exposes only that grower
export const deviceKey = (stgUserId: number): string => hmac(secret(), `device:v1:${stgUserId}`);

export interface SignedBatch {
  clientBatchId: string;
  tagCode: string;
  grossWeight: number;
  netWeight: number;
  qualityGrade: string;
  pluckedAt: string;
}

export const canonicalBatch = (stgUserId: number, b: SignedBatch): string =>
  [
    b.clientBatchId,
    stgUserId,
    b.tagCode,
    b.grossWeight.toFixed(2),
    b.netWeight.toFixed(2),
    b.qualityGrade,
    b.pluckedAt,
  ].join("|");

export const verifyBatch = (stgUserId: number, message: string, signature: string): boolean =>
  safeEqual(hmac(deviceKey(stgUserId), message), signature.toLowerCase());

export const createTripQr = (tripId: number): string => {
  const body = Buffer.from(JSON.stringify({ v: 1, tripId })).toString("base64url");
  return `${body}.${hmac(secret(), `trip:${body}`)}`;
};

export const readTripQr = (token: string): number => {
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined || !safeEqual(hmac(secret(), `trip:${body}`), signature)) {
    throw new ApiError(400, "Invalid or tampered trip QR");
  }
  return (JSON.parse(Buffer.from(body, "base64url").toString()) as { tripId: number }).tripId;
};
