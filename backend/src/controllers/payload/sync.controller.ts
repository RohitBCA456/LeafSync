import { Request, Response } from "express";
import { asyncHandler } from "../../utilities/asyncHandler.util.js";
import { ApiError } from "../../utilities/ApiError.util.js";
import { ApiResponse } from "../../utilities/ApiResponse.js";
import { pool } from "../../config/db.config.js";
import { inTransaction } from "../../utilities/transaction.util.js";
import { parse, signedBatchSchema, syncSchema } from "../../validation/schemas.js";
import { canonicalBatch, deviceKey, verifyBatch } from "../../services/signature.service.js";
import { assignmentWithRoom } from "../../services/assignment.service.js";
import { clearDriverRoute } from "../../services/cache.service.js";

// Fetched once while online and kept in the phone's secure storage
export const getSigningKey = asyncHandler(async (req: Request, res: Response) => {
  if (req.user?.role !== "stg") throw new ApiError(403, "Only STGs sign batches");
  res.set("Cache-Control", "no-store");
  return res.status(200).json(
    new ApiResponse(200, { stgUserId: req.user.userId, key: deviceKey(req.user.userId), algorithm: "HMAC-SHA256" }, "Signing key"),
  );
});

// Uploads batches logged offline. Safe to repeat: each clientBatchId is stored once.
export const syncPayloads = asyncHandler(async (req: Request, res: Response) => {
  if (req.user?.role !== "stg") throw new ApiError(403, "Only STGs can sync batches");
  const userId = req.user.userId;
  const { batches } = parse(syncSchema, req.body);
  const results: Record<string, unknown>[] = [];

  for (const [index, raw] of batches.entries()) {
    const clientBatchId = (raw as { clientBatchId?: unknown } | null)?.clientBatchId ?? null;
    try {
      const batch = parse(signedBatchSchema, raw);
      const message = canonicalBatch(userId, batch);
      if (!verifyBatch(userId, message, batch.signature)) {
        throw new ApiError(422, "Signature does not match the batch data");
      }
      if (Date.parse(batch.pluckedAt) > Date.now() + 5 * 60 * 1000) {
        throw new ApiError(400, "pluckedAt cannot be in the future");
      }

      const findExisting = async () =>
        (
          await pool.query(
            `SELECT p.payload_id, p.signed_message FROM daily_leaf_payloads p
             JOIN stg s ON s.stg_id = p.stg_id WHERE s.user_id = $1 AND p.client_batch_id = $2;`,
            [userId, batch.clientBatchId],
          )
        ).rows[0];
      const replay = (existing: { payload_id: number; signed_message: string }) => {
        if (existing.signed_message !== message) {
          throw new ApiError(409, "clientBatchId was already used for different data");
        }
        results.push({ index, clientBatchId, outcome: "DUPLICATE", payloadId: existing.payload_id });
      };

      const existing = await findExisting();
      if (existing) {
        replay(existing);
        continue;
      }

      try {
        const saved = await inTransaction(async (client) => {
          const a = await assignmentWithRoom(client, userId, batch.grossWeight);
          const inserted = await client.query(
            `INSERT INTO daily_leaf_payloads
               (assignment_id, stg_id, driver_id, manager_id, gross_weight, net_weight, quality_grade,
                plucking_time, collected_at, client_batch_id, tag_code, signed_message, signature)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),$9,$10,$11,$12) RETURNING payload_id;`,
            [a.assignment_id, a.stg_id, a.driver_id, a.manager_id, batch.grossWeight, batch.netWeight,
             batch.qualityGrade, batch.pluckedAt, batch.clientBatchId, batch.tagCode, message,
             batch.signature.toLowerCase()],
          );
          return { payloadId: inserted.rows[0].payload_id, ...a };
        });
        if (saved.reassignedFrom) {
          await Promise.all([clearDriverRoute(saved.reassignedFrom), clearDriverRoute(saved.driver_user_id)]);
        }
        results.push({ index, clientBatchId, outcome: "CREATED", payloadId: saved.payloadId });
      } catch (error) {
        // A parallel retry of the same upload won the insert
        if ((error as { code?: string }).code !== "23505") throw error;
        replay(await findExisting());
      }
    } catch (error) {
      // One bad batch must not block the rest; server faults still fail the request
      if (!(error instanceof ApiError) || error.statusCode >= 500) throw error;
      results.push({
        index,
        clientBatchId,
        outcome: "REJECTED",
        code: error.statusCode,
        message: error.message,
        errors: error.errors,
      });
    }
  }

  return res.status(200).json(new ApiResponse(200, { results }, "Sync processed"));
});

// Each role sees only its own payloads
export const listPayloads = asyncHandler(async (req: Request, res: Response) => {
  const role = req.user!.role as "stg" | "driver" | "manager";
  const result = await pool.query(
    `SELECT p.payload_id, p.trip_id, p.status, p.tag_code, p.client_batch_id, p.gross_weight, p.net_weight,
            p.driver_gross_weight, p.driver_net_weight, p.accepted_weight, p.quality_multiplier,
            p.quality_grade, p.plucking_time, p.collected_at, su.name AS grower_name
     FROM daily_leaf_payloads p
     JOIN stg s ON s.stg_id = p.stg_id
     JOIN users su ON su.user_id = s.user_id
     WHERE p.${role}_id = (SELECT ${role}_id FROM ${role} WHERE user_id = $1)
     ORDER BY p.payload_id DESC LIMIT 100;`,
    [req.user!.userId],
  );
  return res.status(200).json(new ApiResponse(200, result.rows, "Payloads fetched"));
});
