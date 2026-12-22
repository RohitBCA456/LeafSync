import "../config/env.js";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { role } from "../types/auth.type.js";

const ACCESS_TOKEN_SECRET = process.env.ACCESS_TOKEN_SECRET!;
const REFRESH_TOKEN_SECRET = process.env.REFRESH_TOKEN_SECRET!;

export interface TokenPayload {
  userId: number;
  role: role;
}

export const generateAccessToken = (payload: TokenPayload): string =>
  jwt.sign(payload, ACCESS_TOKEN_SECRET, { expiresIn: "15m" });

// jwtid makes every refresh token unique, even two issued in the same second
export const generateRefreshToken = (payload: TokenPayload): string =>
  jwt.sign(payload, REFRESH_TOKEN_SECRET, {
    expiresIn: "7d",
    jwtid: crypto.randomUUID(),
  });

export const verifyAccessToken = (token: string): TokenPayload =>
  jwt.verify(token, ACCESS_TOKEN_SECRET) as TokenPayload;

export const verifyRefreshToken = (token: string): TokenPayload =>
  jwt.verify(token, REFRESH_TOKEN_SECRET) as TokenPayload;

export const hashToken = (token: string): string =>
  crypto.createHash("sha256").update(token).digest("hex");

export const tokenMatches = (token: string, storedHash: string): boolean => {
  const a = Buffer.from(hashToken(token));
  const b = Buffer.from(storedHash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
