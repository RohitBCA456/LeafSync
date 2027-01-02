import { describe, test, beforeEach, vi, expect } from "vitest";
import { Request, Response, NextFunction } from "express";
import { refreshAccessToken } from "../../../controllers/auth/users.auth.controller.js";
import {
  generateAccessToken,
  tokenMatches,
  TokenPayload,
  verifyRefreshToken,
} from "../../../utilities/token.util.js";
import { pool } from "../../../config/db.config.js";
import { role } from "../../../types/auth.type.js";

vi.mock("../../../utilities/asyncHandler.util.js", () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock("../../../config/db.config.js", () => ({
  pool: { query: vi.fn() },
}));

vi.mock("../../../utilities/token.util.js", () => ({
  verifyRefreshToken: vi.fn(),
  generateAccessToken: vi.fn(),
  tokenMatches: vi.fn(),
}));

const roles: role[] = ["driver", "manager", "stg"];

describe("POST /api/v1/auth/refresh-token", () => {
  let req: Partial<Request>;
  let res: Partial<Response>;
  let next: NextFunction;

  beforeEach(() => {
    vi.clearAllMocks();

    req = {
      body: {},
      signedCookies: {},
      cookies: {},
    };

    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };

    next = vi.fn();
  });

  test("returns 401 if refresh token is missing", async () => {
    await refreshAccessToken(
      req as Request,
      res as Response,
      next as NextFunction,
    );

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 401,
        message: "Refresh token is missing",
      }),
    );
    expect(verifyRefreshToken).not.toHaveBeenCalled();
  });

  test("returns 401 if refresh token is invalid or expired", async () => {
    req.cookies = { refreshToken: "invalid_token" };

    vi.mocked(verifyRefreshToken).mockReturnValue(null as any as TokenPayload);

    await refreshAccessToken(
      req as Request,
      res as Response,
      next as NextFunction,
    );

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 401,
        message: "Invalid or expired refresh token",
      }),
    );
    expect(pool.query).not.toHaveBeenCalled();
  });

  test.each(roles)(
    "returns 403 if user has no stored refresh token (role: %s)",
    async (userRole) => {
      req.cookies = { refreshToken: "valid_token" };

      vi.mocked(verifyRefreshToken).mockReturnValueOnce({
        userId: 1,
        role: userRole,
      });

      vi.mocked(pool.query).mockResolvedValueOnce({
        rows: [],
      } as any);

      await refreshAccessToken(
        req as Request,
        res as Response,
        next as NextFunction,
      );

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 403,
          message: "Invalid or reused refresh token",
        }),
      );
      expect(tokenMatches).not.toHaveBeenCalled();
    },
  );

  test.each(roles)(
    "returns 403 if refresh token does not match stored token (role: %s)",
    async (userRole) => {
      req.cookies = { refreshToken: "valid_token" };

      vi.mocked(verifyRefreshToken).mockReturnValueOnce({
        userId: 1,
        role: userRole,
      });

      vi.mocked(pool.query).mockResolvedValueOnce({
        rows: [
          {
            user_id: 1,
            role: userRole,
            refresh_token: "different_token",
          },
        ],
      } as any);

      vi.mocked(tokenMatches).mockReturnValue(false);

      await refreshAccessToken(
        req as Request,
        res as Response,
        next as NextFunction,
      );

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 403,
          message: "Invalid or reused refresh token",
        }),
      );
      expect(generateAccessToken).not.toHaveBeenCalled();
    },
  );

  test.each(roles)(
    "returns 200 with new access token on successful refresh (role: %s)",
    async (userRole) => {
      req.cookies = { refreshToken: "valid_token" };

      vi.mocked(verifyRefreshToken).mockReturnValue({
        userId: 1,
        role: userRole,
      });

      vi.mocked(pool.query).mockResolvedValueOnce({
        rows: [
          {
            user_id: 1,
            role: userRole,
            refresh_token: "valid_token",
          },
        ],
      } as any);

      vi.mocked(tokenMatches).mockReturnValue(true);
      vi.mocked(generateAccessToken).mockReturnValue("new_access_token");

      await refreshAccessToken(
        req as Request,
        res as Response,
        next as NextFunction,
      );

      expect(generateAccessToken).toHaveBeenCalledWith({
        userId: 1,
        role: userRole,
      });
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 200,
          message: "Token refreshed successfully",
          data: { accessToken: "new_access_token" },
        }),
      );
      expect(next).not.toHaveBeenCalled();
    },
  );
});