import { z } from "zod";
import { ApiError } from "../utilities/ApiError.util.js";

export const parse = <T>(schema: z.ZodType<T>, input: unknown): T => {
  const result = schema.safeParse(input ?? {});
  if (!result.success) {
    const errors = result.error.issues.map((i) => ({
      field: i.path.join("."),
      message: i.message,
    }));
    throw new ApiError(400, "Validation failed", errors);
  }
  return result.data;
};

const email = z.string().trim().toLowerCase().pipe(z.email().max(150));
// bcrypt ignores everything after 72 bytes
const newPassword = z
  .string()
  .min(8)
  .refine((v) => Buffer.byteLength(v) <= 72, "Password must be at most 72 bytes");
const id = z.coerce.number().int().positive().max(2147483647);
const latitude = z.coerce.number().min(-90).max(90);
const longitude = z.coerce.number().min(-180).max(180);
const upper = (v: unknown) => (typeof v === "string" ? v.trim().toUpperCase() : v);
const lower = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : v);
const weight = z.coerce.number().positive().max(999999.99);

export const registerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email,
  password: newPassword,
  ph_number: z.string().trim().regex(/^\+?\d{7,14}$/, "Invalid phone number"),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  otp: z.string().trim().regex(/^\d{6}$/, "OTP must be 6 digits"),
  role: z.preprocess(lower, z.enum(["stg", "driver", "manager"])),
  managerInviteCode: z.string().optional(),
});

export const loginSchema = z.object({ email, password: z.string().min(1) });
export const emailSchema = z.object({ email });
export const resetPasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword,
});
export const avatarSchema = z.object({ fileUrl: z.url({ protocol: /^https$/ }) });

export const payloadSchema = z
  .object({
    gross_weight: weight,
    net_weight: weight,
    quality_grade: z.preprocess(upper, z.enum(["FINE", "FINE_PLUS", "STANDARD"]).default("STANDARD")),
    status: z.preprocess(upper, z.literal("IN_TRANSIT").default("IN_TRANSIT")),
    pluckingTime: z.iso.datetime({ offset: true, local: true }),
  })
  .refine((v) => v.net_weight <= v.gross_weight, {
    message: "net_weight cannot exceed gross_weight",
    path: ["net_weight"],
  });

export const payloadStatusSchema = z.object({
  status: z.preprocess(upper, z.enum(["COLLECTED", "DELIVERED"])),
});
export const driverPayloadWeightSchema = z
  .object({ gross_weight: weight, net_weight: weight })
  .refine((v) => v.net_weight <= v.gross_weight, {
    message: "net_weight cannot exceed gross_weight",
    path: ["net_weight"],
  });
export const payloadParamsSchema = z.object({ payloadId: id });
export const stgParamsSchema = z.object({ stgId: id });
export const createRequestSchema = z.object({ managerId: id });
export const assignDriverSchema = z.object({ stgUserId: id });
export const updateRequestSchema = z.object({
  userId: id,
  role: z.preprocess(lower, z.enum(["stg", "driver"])),
  status: z.preprocess(upper, z.enum(["ACCEPTED", "REJECTED"])),
});

export const locationSchema = z.object({ latitude, longitude });
export const tripSchema = z.object({ tripId: id });
