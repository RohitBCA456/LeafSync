import { NextFunction, Request, Response } from "express";
import { test, describe, beforeEach, afterEach, vi, expect } from "vitest";
import { uploadAvatarToS3 } from "../../../controllers/auth/users.auth.controller.js";
import { ApiError } from "../../../utilities/ApiError.util.js";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import crypto from "crypto";

vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: vi.fn(),
}));

vi.mock("@aws-sdk/client-s3", () => ({
  PutObjectCommand: vi.fn(),
  S3Client: vi.fn(),
}));

vi.mock("../../../utilities/asyncHandler.util.js", () => ({
  asyncHandler: (fn: Function) => fn,
}));

describe("POST /api/v1/users/upload", () => {
  let req: Partial<Request>;
  let res: Partial<Response>;
  let next: NextFunction;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.BUCKET_NAME = "test_bucket";

    req = {
      body: {},
      user: { userId: 42 } as any,
      file: { mimetype: "image/jpeg" } as Express.Multer.File,
    };

    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };

    next = vi.fn();
  });

  test("returns 401 if req.user is missing", async () => {
    delete req.user;

    await uploadAvatarToS3(
      req as Request,
      res as Response,
      next as NextFunction,
    );

    expect(next).toHaveBeenCalledTimes(1);
    const error = (next as any).mock.calls[0][0];
    expect(error).toBeInstanceOf(ApiError);
    expect(error.statusCode).toBe(401);
    expect(error.message).toBe("Unauthorized access");
  });

  test("return 400 if image is not attached", async () => {
    delete req.file;

    await uploadAvatarToS3(
      req as Request,
      res as Response,
      next as NextFunction,
    );

    expect(next).toHaveBeenCalledTimes(1);
    const error = (next as any).mock.calls[0][0];
    expect(error).toBeInstanceOf(ApiError);
    expect(error.statusCode).toBe(400);
    expect(error.message).toBe("Profile image file is required");
  });

  test.each(["application/pdf", "text/plan", "application/msword"])(
    "return 400 if extension is not matching",
    async (mimetype) => {
      req.file = { mimetype } as Express.Multer.File;

      await uploadAvatarToS3(
        req as Request,
        res as Response,
        next as NextFunction,
      );

      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as any).mock.calls[0][0];

      expect(error.statusCode).toBe(400);
      expect(error).toBeInstanceOf(ApiError);
      expect(error.message).toBe("Only JPEG, PNG or WEBP images are allowed");
      expect(getSignedUrl).not.toHaveBeenCalled();
    },
  );

  test.each([
    ["image/jpeg", "jpg"],
    ["image/png", "png"],
    ["image/webp", "webp"],
  ])("return 200 and signedUrl", async (mimetype, extension) => {
    const mockUUID = "123e4567-e89b-12d3-a456-426614174000";
    const mockSignedUrl = "https://test_bucket.s3.amazonaws.com/signed-url";

    req.file = { mimetype } as Express.Multer.File;

    vi.spyOn(crypto, "randomUUID").mockReturnValue(mockUUID);
    vi.mocked(getSignedUrl).mockResolvedValue(mockSignedUrl);

    await uploadAvatarToS3(
      req as Request,
      res as Response,
      next as NextFunction,
    );

    const expectedKey = `uploads/users/profile/42/${mockUUID}.${extension}`;

    expect(PutObjectCommand).toHaveBeenCalledWith({
      Bucket: "test_bucket",
      Key: expectedKey,
      ContentType: mimetype,
    });

    expect(getSignedUrl).toHaveBeenCalledTimes(1);

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 201,
        data: {
          presignedUrl: mockSignedUrl,
          s3Key: expectedKey,
        },
        message: "Presigned URL generated successfully",
      }),
    );
  });

  test.each([
    ["image/jpeg", "jpg"],
    ["image/png", "png"],
    ["image/webp", "webp"],
  ])("return 500 if getSignedUrl throws an error for %s", async (mimetype) => {
    const s3Error = new Error("AWS failure");
    req.file = { mimetype } as Express.Multer.File;

    vi.mocked(getSignedUrl).mockRejectedValue(s3Error);

    await uploadAvatarToS3(
      req as Request,
      res as Response,
      next as NextFunction,
    );

    expect(next).toHaveBeenCalledTimes(1);
    const error = (next as any).mock.calls[0][0];
    expect(error).toBeInstanceOf(ApiError);
    expect(error.statusCode).toBe(500);
    expect(error.message).toBe("Error while uploading profile to S3");
    expect(res.status).not.toHaveBeenCalled();
  });
});
