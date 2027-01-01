import { test, vi, expect, beforeEach, afterEach, describe } from "vitest";
import { parse } from "../../../validation/schemas.js";
import { verifyOtpCode } from "../../../services/verifyOtp.service.js";
import bcrypt from "bcrypt";
import { pool } from "../../../config/db.config.js";
import { register } from "../../../controllers/auth/users.auth.controller.js";
import { NextFunction, Request, Response } from "express";

vi.mock("../../../config/db.config.js", () => ({
  pool: { query: vi.fn() },
}));

vi.mock("../../../services/verifyOtp.service.js", () => ({
  verifyOtpCode: vi.fn(),
}));

vi.mock("bcrypt", () => ({
  default: { hash: vi.fn() },
}));

vi.mock("../../../utilities/token.util.js", () => ({
  generateAccessToken: vi.fn(() => "access_token"),
  generateRefreshToken: vi.fn(() => "refresh_token"),
  hashToken: vi.fn(() => "hashed_token"),
}));

vi.mock("../../../utilities/asyncHandler.util.js", () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock("../../../validation/schemas.js", () => ({
  parse: vi.fn(),
  registerSchema: {},
}));

describe("POST /api/v1/users/register", () => {
  const baseBody = {
    name: "test_user",
    email: "test@example.com",
    password: "test_pass",
    ph_number: "9999999999",
    latitude: 26.1,
    longitude: 91.7,
    otp: "123456",
    role: "user",
  };

  let req: Partial<Request>;
  let res: Partial<Response>;
  let next: NextFunction;

  beforeEach(() => {
    vi.clearAllMocks();
    req = { body: { ...baseBody } };
    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
      cookie: vi.fn(),
    };
    next = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("return 201 and registers user successfully", async () => {
    vi.mocked(parse).mockReturnValue(req.body);
    vi.mocked(verifyOtpCode).mockResolvedValue(true);
    vi.mocked(bcrypt.hash).mockResolvedValue("hashed_pass" as never);
    vi.mocked(pool.query)
      .mockResolvedValueOnce({ rows: [] } as any)
      .mockResolvedValueOnce({ rows: [{ user_id: 1, role: "user" }] } as any)
      .mockResolvedValueOnce({ rowCount: 1 } as any);

    await register(req as Request, res as Response, next as NextFunction);

    expect(res.status).toHaveBeenCalledWith(201);
    expect(next).not.toHaveBeenCalled();
  });

  test("return 403 if role is manager and invite code is invalid", async () => {
    vi.stubEnv("MANAGER_INVITE_CODE", "SECRET_CODE");
    req.body = {
      ...baseBody,
      role: "manager",
      managerInviteCode: "WRONG_CODE",
    };

    vi.mocked(parse).mockReturnValue(req.body);

    await register(req as Request, res as Response, next as NextFunction);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 403,
        message: "A valid manager invite code is required",
      }),
    );
    expect(pool.query).not.toHaveBeenCalled();
  });

  test("return 409 if user already exists", async () => {
    vi.mocked(parse).mockReturnValue(req.body);
    vi.mocked(pool.query).mockResolvedValueOnce({
      rows: [
        { user_id: 1, email: "test@example.com", ph_number: "9999999999" },
      ],
    } as any);

    await register(req as Request, res as Response, next as NextFunction);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 409,
        message:
          "User already exists with this email or phone number. Please login instead.",
      }),
    );
    expect(verifyOtpCode).not.toHaveBeenCalled();
  });

  test("return 400 if OTP is invalid or expired", async () => {
    vi.mocked(parse).mockReturnValue(req.body);
    vi.mocked(pool.query).mockResolvedValueOnce({ rows: [] } as any);
    vi.mocked(verifyOtpCode).mockResolvedValue(false);

    await register(req as Request, res as Response, next as NextFunction);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        message: "Invalid or expired OTP code",
      }),
    );
  });
});
