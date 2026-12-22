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
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }

  if (req.get("origin") !== allowedOrigin) {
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