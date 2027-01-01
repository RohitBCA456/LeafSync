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
    pluckingTime: z.iso
      .datetime({ offset: true, local: true })
      .refine((v) => Date.parse(v) <= Date.now() + 5 * 60 * 1000, "pluckingTime cannot be in the future"),
  })
  .refine((v) => v.net_weight <= v.gross_weight, {
    message: "net_weight cannot exceed gross_weight",
    path: ["net_weight"],
  });

export const payloadStatusSchema = z.object({
  status: z.preprocess(upper, z.literal("COLLECTED", { error: "Drivers can only set COLLECTED; delivery is confirmed by the factory" })),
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

const rupees = z.coerce
  .number()
  .min(0)
  .max(1_000_000)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "At most 2 decimal places");

export const syncSchema = z.object({ batches: z.array(z.unknown()).min(1).max(100) });
export const signedBatchSchema = z
  .object({
    clientBatchId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    tagCode: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    grossWeight: z.number().positive().max(999999.99),
    netWeight: z.number().positive().max(999999.99),
    qualityGrade: z.enum(["FINE", "FINE_PLUS", "STANDARD"]),
    pluckedAt: z.iso.datetime({ offset: true }),
    signature: z.string().regex(/^[a-fA-F0-9]{64}$/),
  })
  .refine((v) => v.netWeight <= v.grossWeight, { message: "netWeight cannot exceed grossWeight", path: ["netWeight"] });

export const tripParamsSchema = z.object({ tripId: id });
export const scanSchema = z.object({ qr: z.string().min(1).max(500) });
export const receiveSchema = z.object({
  qr: z.string().min(1).max(500),
  buyingRatePerKg: rupees.refine((v) => v > 0, "Must be greater than 0"),
  driverFreightFee: rupees,
  adjustments: z
    .array(
      z.object({
        payloadId: id,
        acceptedWeightKg: z.number().min(0).max(999999.99).optional(),
        qualityMultiplier: z.number().min(0).max(1).optional(),
      }),
    )
    .max(500)
    .default([]),
});
export const payoutAccountSchema = z.union([
  z.strictObject({
    accountHolderName: z.string().trim().min(3).max(100),
    upiId: z.string().trim().regex(/^[\w.-]{2,}@[A-Za-z]{2,}$/, "Invalid UPI ID"),
  }),
  z.strictObject({
    accountHolderName: z.string().trim().min(3).max(100),
    accountNumber: z.string().regex(/^\d{6,18}$/, "Invalid account number"),
    ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "Invalid IFSC code"),
  }),
]);
export const capacitySchema = z.object({ capacityKg: z.coerce.number().min(50).max(20000) });
