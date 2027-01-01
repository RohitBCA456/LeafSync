import { avatarSchema, parse } from "./../../../validation/schemas.js";
import { describe, test, beforeEach, vi, expect } from "vitest";
import { updateAvatarUrl } from "../../../controllers/auth/users.auth.controller.js";
import { NextFunction, Request, Response } from "express";
import { pool } from "../../../config/db.config.js";

vi.mock("../../../validation/schemas.js", () => ({
  parse: vi.fn(),
  avatarSchema: {},
}));

vi.mock("../../../config/db.config.js", () => ({
  pool: { query: vi.fn() },
}));

vi.mock("../../../utilities/asyncHandler.util.js", () => ({
  asyncHandler: (fn: Function) => fn,
}));

describe("POST /api/v1/users/update-avatar", () => {
  let req: Partial<Request>;
  let res: Partial<Response>;
  let next: NextFunction;

  beforeEach(() => {
    vi.clearAllMocks();

    req = {
      body: {},
      user: { userId: 42 } as any,
    };

    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };

    next = vi.fn();
  });

  test("return 401 if req.user is missing", async () => {
    delete req.user;

    await updateAvatarUrl(
      req as Request,
      res as Response,
      next as NextFunction,
    );

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 401,
        message: "Unauthorized access",
      }),
    );
  });

  test("return 200 and update avatar successfully", async () => {
    const mockFileUrl = "https://example.com/avatar.jpg";

    vi.mocked(parse).mockReturnValue({ fileUrl: mockFileUrl });
    vi.mocked(pool.query).mockResolvedValueOnce({
      rows: [{ user_id: 42, avatar_url: mockFileUrl }],
    } as any);

    await updateAvatarUrl(
      req as Request,
      res as Response,
      next as NextFunction,
    );

    expect(next).not.toHaveBeenCalled();
    expect(parse).toHaveBeenCalledWith(avatarSchema, req.body);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 200,
        message: "Updated avatar successfully",
      }),
    );
  });

  test("return 500 if database query fails", async () => {
    const mockFileUrl = "https://example.com/avatar.jpg";

    vi.mocked(parse).mockReturnValue({ fileUrl: mockFileUrl });
    vi.mocked(pool.query).mockRejectedValueOnce(new Error("Database error"));

    await updateAvatarUrl(
      req as Request,
      res as Response,
      next as NextFunction,
    );

    expect(next).toHaveBeenCalledTimes(1);
    const error = (next as any).mock.calls[0][0];
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("Error while updating avatar URL");
  });
});
