import { describe, test, beforeEach, afterEach, vi, expect } from "vitest";
import { Request, Response, NextFunction } from "express";
import { parse, emailSchema } from "../../../validation/schemas.js";
import { sendOtp } from "../../../controllers/auth/users.auth.controller.js";
import { sendOtpEmail } from "../../../services/otp.service.js";

vi.mock("../../../validation/schemas.js", () => ({
  parse: vi.fn(),
  emailSchema: {},
}));

vi.mock("../../../services/otp.service.js", () => ({
  sendOtpEmail: vi.fn(),
}));

vi.mock("../../../utilities/asyncHandler.util.js", () => ({
  asyncHandler: (fn: Function) => fn,
}));

describe("POST /api/v1/users/send-otp", () => {
  let req: Partial<Request>;
  let res: Partial<Response>;
  let next: NextFunction;

  beforeEach(() => {
    vi.clearAllMocks();

    req = {
      body: {},
    };

    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };

    next = vi.fn();
  });

  test("return 500 if failed to send OTP", async () => {
    vi.mocked(parse).mockReturnValue({ email: "test@example.com" });
    vi.mocked(sendOtpEmail).mockRejectedValueOnce(
      new Error("Failed to send OTP"),
    );

    await sendOtp(req as Request, res as Response, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(1);
    const error = (next as any).mock.calls[0][0];
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("Failed to send OTP");
  });

  test("return 200 if OTP sent successfully", async () => {
    vi.mocked(parse).mockReturnValue({ email: "test@example.com" });
    vi.mocked(sendOtpEmail).mockResolvedValueOnce(true);

    await sendOtp(req as Request, res as Response, next as NextFunction);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 200,
        message: "OTP sent successfully",
      }),
    );
  });
});
