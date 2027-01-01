import { Request, Response, NextFunction } from "express";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const allowedOrigin = new URL(
  process.env.ORIGIN ?? "http://localhost:5500",
).origin;

export const enforceSameOrigin = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  // Signed server-to-server webhooks have no origin
  if (SAFE_METHODS.has(req.method) || req.path === "/api/v1/payments/webhook") {
    next();
    return;
  }

  const origin = req.get("origin");
  // Mobile apps send no Origin. Browsers always do on cross-site writes, so a
  // request with no Origin and no cookies cannot be a forgery.
  if (!origin && !req.headers.cookie) {
    next();
    return;
  }

  if (origin !== allowedOrigin) {
    res.status(403).json({
      statusCode: 403,
      success: false,
      message: "Request origin is not allowed",
      errors: [],
    });
    return;
  }

  next();
};