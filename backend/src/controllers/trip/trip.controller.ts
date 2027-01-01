import { Request, Response } from "express";
import type { PoolClient } from "pg";
import { asyncHandler } from "../../utilities/asyncHandler.util.js";
import { ApiError } from "../../utilities/ApiError.util.js";
import { ApiResponse } from "../../utilities/ApiResponse.js";
import { pool } from "../../config/db.config.js";
import { inTransaction } from "../../utilities/transaction.util.js";
import { parse, receiveSchema, scanSchema, tripParamsSchema } from "../../validation/schemas.js";
import { createTripQr, readTripQr, verifyBatch } from "../../services/signature.service.js";
import { calculateSettlement, weightedPluckTime } from "../../services/settlement.math.js";
import { createOrder } from "../../services/razorpay.service.js";
import { retryFailedPayouts } from "../../services/payout.service.js";
import { clearDriverRoute, clearUnifiedDocs } from "../../services/cache.service.js";

type Db = PoolClient | typeof pool;

const profileId = async (role: "driver" | "manager", userId: number): Promise<number> => {
  const result = await pool.query(
    `SELECT ${role}_id AS id FROM ${role} WHERE user_id = $1 AND doc_verification_status = 'VERIFIED';`,
    [userId],
  );
  if (!result.rows[0]) throw new ApiError(403, `A verified ${role} is required`);
  return result.rows[0].id;
};

const tripDetails = async (db: Db, tripId: number) => {
  const trip = (await db.query(`SELECT * FROM trips WHERE trip_id = $1;`, [tripId])).rows[0];
  const batches = (
    await db.query(
      `SELECT p.payload_id, p.tag_code, u.user_id AS grower_user_id, u.name AS grower_name,
              p.gross_weight AS grower_gross_weight, p.net_weight AS grower_net_weight,
              p.driver_net_weight, p.accepted_weight, p.quality_multiplier, p.quality_grade,
              p.plucking_time, p.signed_message, p.signature
       FROM daily_leaf_payloads p
       JOIN stg s ON s.stg_id = p.stg_id
       JOIN users u ON u.user_id = s.user_id
       WHERE p.trip_id = $1 ORDER BY p.payload_id;`,
      [tripId],
    )
  ).rows;
  const now = Date.now();
  return {
    trip,
    batches: batches.map(({ signed_message, signature, ...b }) => ({
      ...b,
      ageMinutes: Math.round((now - b.plucking_time.getTime()) / 60000),
      // null: entered online, so there is no offline signature to check
      signatureVerified: signature ? verifyBatch(b.grower_user_id, signed_message, signature) : null,
    })),
  };
};

// The driver consolidates every collected batch into one master trip
export const createTrip = asyncHandler(async (req: Request, res: Response) => {
  if (req.user?.role !== "driver") throw new ApiError(403, "Only drivers can create trips");
  const driverId = await profileId("driver", req.user.userId);

  const tripId = await inTransaction(async (client) => {
    const rows = (
      await client.query(
        `SELECT p.payload_id, p.manager_id, p.driver_net_weight, p.plucking_time
         FROM daily_leaf_payloads p
         JOIN driver d ON d.driver_id = p.driver_id AND d.requested_garden_manager_id = p.manager_id
         WHERE p.driver_id = $1 AND p.status = 'COLLECTED' AND p.trip_id IS NULL
         FOR UPDATE OF p;`,
        [driverId],
      )
    ).rows;
    if (rows.length === 0) throw new ApiError(409, "No collected batches are waiting for a trip");

    const total = rows.reduce((sum, r) => sum + Number(r.driver_net_weight), 0);
    const average = weightedPluckTime(
      rows.map((r) => ({ weightKg: Number(r.driver_net_weight), pluckedAt: r.plucking_time })),
    );
    const trip = await client.query(
      `INSERT INTO trips (driver_id, manager_id, total_weight_kg, weighted_pluck_time)
       VALUES ($1, $2, $3, $4) RETURNING trip_id;`,
      [driverId, rows[0].manager_id, total.toFixed(2), average],
    );
    const id: number = trip.rows[0].trip_id;
    await client.query(`UPDATE daily_leaf_payloads SET trip_id = $1 WHERE payload_id = ANY($2::int[]);`, [
      id,
      rows.map((r) => r.payload_id),
    ]);
    return id;
  });

  return res
    .status(201)
    .json(new ApiResponse(201, { ...(await tripDetails(pool, tripId)), qr: createTripQr(tripId) }, "Trip created"));
});

// Growers see a trip they are part of, but only their own batches in it
export const getTrip = asyncHandler(async (req: Request, res: Response) => {
  const { tripId } = parse(tripParamsSchema, req.params);
  const { userId, role } = req.user!;
  const access = await pool.query(
    `SELECT 1 FROM trips t
     WHERE t.trip_id = $1 AND (
       ($3 = 'driver' AND t.driver_id = (SELECT driver_id FROM driver WHERE user_id = $2)) OR
       ($3 = 'manager' AND t.manager_id = (SELECT manager_id FROM manager WHERE user_id = $2)) OR
       ($3 = 'stg' AND EXISTS (SELECT 1 FROM daily_leaf_payloads p JOIN stg s ON s.stg_id = p.stg_id
                               WHERE p.trip_id = t.trip_id AND s.user_id = $2)));`,
    [tripId, userId, role],
  );
  if (!access.rowCount) throw new ApiError(404, "Trip not found");

  const details = await tripDetails(pool, tripId);
  const mine = role === "stg";
  const payouts = await pool.query(
    `SELECT payout_id, user_id, kind, amount_paise / 100.0 AS amount, status FROM payouts
     WHERE trip_id = $1 AND ($2::int IS NULL OR user_id = $2) ORDER BY payout_id;`,
    [tripId, mine ? userId : null],
  );
  return res.status(200).json(
    new ApiResponse(
      200,
      {
        trip: details.trip,
        batches: mine ? details.batches.filter((b) => b.grower_user_id === userId) : details.batches,
        payouts: payouts.rows,
        ...(role === "driver" ? { qr: createTripQr(tripId) } : {}),
      },
      "Trip fetched",
    ),
  );
});

const ownTripFromQr = async (qr: string, managerId: number): Promise<number> => {
  const tripId = readTripQr(qr);
  const trip = await pool.query(`SELECT 1 FROM trips WHERE trip_id = $1 AND manager_id = $2;`, [tripId, managerId]);
  if (!trip.rowCount) throw new ApiError(404, "This trip is not for your factory");
  return tripId;
};

export const scanTrip = asyncHandler(async (req: Request, res: Response) => {
  if (req.user?.role !== "manager") throw new ApiError(403, "Only managers can scan trips");
  const managerId = await profileId("manager", req.user.userId);
  const { qr } = parse(scanSchema, req.body);
  const tripId = await ownTripFromQr(qr, managerId);
  return res.status(200).json(new ApiResponse(200, await tripDetails(pool, tripId), "Trip unpacked"));
});

// Factory gate: record accepted weights and quality, then raise one invoice
export const receiveTrip = asyncHandler(async (req: Request, res: Response) => {
  if (req.user?.role !== "manager") throw new ApiError(403, "Only managers can receive trips");
  const managerId = await profileId("manager", req.user.userId);
  const { tripId } = parse(tripParamsSchema, req.params);
  const input = parse(receiveSchema, req.body);
  if ((await ownTripFromQr(input.qr, managerId)) !== tripId) throw new ApiError(400, "QR belongs to another trip");

  const feeBps = Number(process.env.PLATFORM_FEE_BPS ?? 150);

  const driverUserId = await inTransaction(async (client) => {
    const trip = (await client.query(`SELECT * FROM trips WHERE trip_id = $1 FOR UPDATE;`, [tripId])).rows[0];
    if (trip.status !== "CREATED") throw new ApiError(409, "Trip has already been received");

    const batches = (
      await client.query(
        `SELECT p.payload_id, p.assignment_id, p.driver_net_weight, s.user_id
         FROM daily_leaf_payloads p JOIN stg s ON s.stg_id = p.stg_id
         WHERE p.trip_id = $1 ORDER BY p.payload_id;`,
        [tripId],
      )
    ).rows;

    const adjustments = new Map(input.adjustments.map((a) => [a.payloadId, a]));
    for (const id of adjustments.keys()) {
      if (!batches.some((b) => b.payload_id === id)) throw new ApiError(400, `Payload ${id} is not in this trip`);
    }

    const accepted = batches.map((b) => {
      const change = adjustments.get(b.payload_id);
      const weight = change?.acceptedWeightKg ?? Number(b.driver_net_weight);
      if (weight > Number(b.driver_net_weight)) {
        throw new ApiError(400, `Accepted weight exceeds the scale weight of payload ${b.payload_id}`);
      }
      return {
        payloadId: b.payload_id,
        userId: b.user_id,
        acceptedWeightKg: weight,
        qualityMultiplier: change?.qualityMultiplier ?? 1,
      };
    });

    const freight = Math.round(input.driverFreightFee * 100);
    const rate = Math.round(input.buyingRatePerKg * 100);
    const totals = calculateSettlement(accepted, rate, freight, feeBps);
    if (totals.invoiceTotalPaise < 100) throw new ApiError(400, "Invoice total must be at least Rs 1");

    for (const a of accepted) {
      await client.query(
        `UPDATE daily_leaf_payloads SET accepted_weight = $2, quality_multiplier = $3, status = 'DELIVERED'
         WHERE payload_id = $1;`,
        [a.payloadId, a.acceptedWeightKg, a.qualityMultiplier],
      );
    }
    await client.query(
      `UPDATE driver_stg_assignments SET status = 'COMPLETED' WHERE assignment_id = ANY($1::int[]) AND status = 'ACTIVE';`,
      [batches.map((b) => b.assignment_id)],
    );
    await client.query(
      `UPDATE trips SET status = 'RECEIVED', received_at = NOW(), buying_rate_paise = $2, freight_fee_paise = $3,
         leaf_value_paise = $4, invoice_total_paise = $5, platform_fee_paise = $6, platform_fee_bps = $7
       WHERE trip_id = $1;`,
      [tripId, rate, freight, totals.leafValuePaise, totals.invoiceTotalPaise, totals.platformFeePaise, feeBps],
    );
    const driver = await client.query(`SELECT user_id FROM driver WHERE driver_id = $1;`, [trip.driver_id]);
    return driver.rows[0].user_id as number;
  });

  await Promise.all([clearDriverRoute(driverUserId), clearUnifiedDocs(managerId)]);
  return res.status(200).json(new ApiResponse(200, await tripDetails(pool, tripId), "Trip received and invoiced"));
});

// One payment for leaf value plus freight. Calling again returns the same order.
export const payTrip = asyncHandler(async (req: Request, res: Response) => {
  if (req.user?.role !== "manager") throw new ApiError(403, "Only managers can pay");
  const managerId = await profileId("manager", req.user.userId);
  const { tripId } = parse(tripParamsSchema, req.params);

  const order = await inTransaction(async (client) => {
    const trip = (
      await client.query(`SELECT * FROM trips WHERE trip_id = $1 AND manager_id = $2 FOR UPDATE;`, [tripId, managerId])
    ).rows[0];
    if (!trip) throw new ApiError(404, "Trip not found");
    if (trip.status !== "RECEIVED") throw new ApiError(409, "Trip is not awaiting payment");

    let orderId: string = trip.gateway_order_id;
    if (!orderId) {
      orderId = (await createOrder(Number(trip.invoice_total_paise), `leafsync-trip-${tripId}`)).id;
      await client.query(`UPDATE trips SET gateway_order_id = $2 WHERE trip_id = $1;`, [tripId, orderId]);
    }
    return {
      orderId,
      amountPaise: Number(trip.invoice_total_paise),
      currency: "INR",
      keyId: process.env.RAZORPAY_KEY_ID,
    };
  });

  return res.status(201).json(new ApiResponse(201, order, "Payment order ready"));
});

export const retryPayouts = asyncHandler(async (req: Request, res: Response) => {
  if (req.user?.role !== "manager") throw new ApiError(403, "Only managers can retry payouts");
  const managerId = await profileId("manager", req.user.userId);
  const { tripId } = parse(tripParamsSchema, req.params);
  const trip = await pool.query(`SELECT 1 FROM trips WHERE trip_id = $1 AND manager_id = $2;`, [tripId, managerId]);
  if (!trip.rowCount) throw new ApiError(404, "Trip not found");
  await retryFailedPayouts(tripId);
  const payouts = await pool.query(`SELECT payout_id, kind, status FROM payouts WHERE trip_id = $1;`, [tripId]);
  return res.status(200).json(new ApiResponse(200, payouts.rows, "Payouts processed"));
});
