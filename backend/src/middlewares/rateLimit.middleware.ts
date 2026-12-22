import crypto from "crypto";
import { RequestHandler } from "express";
import { redisClient } from "../config/redis.config.js";

interface RateLimitOptions {
  bucket: string;
  windowSeconds: number;
  ipLimit: number;
  identityLimit: number;
}

const hash = (value: string): string =>
  crypto.createHash("sha256").update(value).digest("hex");

export const createRateLimit = ({
  bucket,
  windowSeconds,
  ipLimit,
  identityLimit,
}: RateLimitOptions): RequestHandler => async (req, res, next) => {
  try {
    const identities = [
      { value: `ip:${req.ip ?? "unknown"}`, limit: ipLimit },
    ];
    const email = req.body?.email;
    if (typeof email === "string" && email.trim()) {
      identities.push({
        value: `email:${email.trim().toLowerCase()}`,
        limit: identityLimit,
      });
    }

    for (const identity of identities) {
      const key = `rate_limit:${bucket}:${hash(identity.value)}`;
      const count = await redisClient.incr(key);
      if (count === 1) await redisClient.expire(key, windowSeconds);
      if (count > identity.limit) {
        res.status(429).json({
          statusCode: 429,
          success: false,
          message: "Too many requests. Please try again later.",
          errors: [],
        });
        return;
      }
    }

    next();
  } catch (error) {
    next(error);
  }
};