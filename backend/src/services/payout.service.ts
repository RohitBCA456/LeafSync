import axios from "axios";
import type { PoolClient } from "pg";
import { pool } from "../config/db.config.js";
import { resend } from "../config/resend.config.js";
import { inTransaction } from "../utilities/transaction.util.js";
import { calculateSettlement } from "./settlement.math.js";
import { createPayout, fetchOrderPayments, fetchPayout, GatewayPayout } from "./razorpay.service.js";

const FAILED_STATES = new Set(["failed", "reversed", "rejected", "cancelled"]);

// Marks a trip PAID and writes every payout row in one transaction.
// Returns false when there is nothing to do (unknown order, wrong amount, already paid).
export const recordPayment = async (
  client: PoolClient,
  orderId: string,
  paymentId: string,
  amountPaise: number,
  currency: string,
): Promise<number | null> => {
  const trip = (
    await client.query(`SELECT * FROM trips WHERE gateway_order_id = $1 FOR UPDATE;`, [orderId])
  ).rows[0];
  if (!trip || trip.status !== "RECEIVED") return null;
  if (currency !== "INR" || Number(trip.invoice_total_paise) !== amountPaise) {
    console.error(`Payment ${paymentId} does not match the invoice of trip ${trip.trip_id}`);
    return null;
  }

  await client.query(
    `UPDATE trips SET status = 'PAID', gateway_payment_id = $2, paid_at = NOW() WHERE trip_id = $1;`,
    [trip.trip_id, paymentId],
  );

  const batches = await client.query(
    `SELECT s.user_id, p.accepted_weight, p.quality_multiplier
     FROM daily_leaf_payloads p JOIN stg s ON s.stg_id = p.stg_id
     WHERE p.trip_id = $1;`,
    [trip.trip_id],
  );
  // The fee is the one fixed on the invoice, even if the setting changed since
  const { growerShares } = calculateSettlement(
    batches.rows.map((r) => ({
      userId: r.user_id,
      acceptedWeightKg: Number(r.accepted_weight),
      qualityMultiplier: Number(r.quality_multiplier),
    })),
    Number(trip.buying_rate_paise),
    Number(trip.freight_fee_paise),
    trip.platform_fee_bps,
  );

  const driver = await client.query(`SELECT user_id FROM driver WHERE driver_id = $1;`, [trip.driver_id]);
  const rows = [
    ...growerShares.map((s) => ({ ...s, kind: "GROWER" })),
    { userId: driver.rows[0].user_id, amountPaise: Number(trip.freight_fee_paise), kind: "FREIGHT" },
  ].filter((r) => r.amountPaise > 0);

  for (const row of rows) {
    await client.query(
      `INSERT INTO payouts (trip_id, user_id, kind, amount_paise, status)
       VALUES ($1, $2, $3, $4,
         CASE WHEN EXISTS (SELECT 1 FROM payout_accounts WHERE user_id = $2) THEN 'PENDING' ELSE 'ON_HOLD' END)
       ON CONFLICT (trip_id, user_id, kind) DO NOTHING;`,
      [trip.trip_id, row.userId, row.kind, row.amountPaise],
    );
  }
  return trip.trip_id;
};

const notify = async (userId: number, tripId: number, amountPaise: number) => {
  const user = (await pool.query(`SELECT email, name FROM users WHERE user_id = $1;`, [userId])).rows[0];
  if (!user) return;
  await resend.emails.send({
    from: "LeafSync <onboarding@resend.dev>",
    to: [user.email],
    subject: "LeafSync payment settled",
    text: `Rs ${(amountPaise / 100).toFixed(2)} for trip #${tripId} has been paid to your account.`,
  });
};

const refreshTripStatus = (tripId: number) =>
  pool.query(
    `UPDATE trips t SET
       status = CASE WHEN x.open = 0 THEN 'SETTLED' ELSE 'PAID' END,
       settled_at = CASE WHEN x.open = 0 THEN COALESCE(settled_at, NOW()) ELSE NULL END
     FROM (SELECT COUNT(*) FILTER (WHERE status <> 'PAID') AS open FROM payouts WHERE trip_id = $1) x
     WHERE t.trip_id = $1 AND t.status IN ('PAID','SETTLED');`,
    [tripId],
  );

export const applyPayoutStatus = async (payoutId: number, gateway: GatewayPayout): Promise<void> => {
  const status = gateway.status === "processed" ? "PAID" : FAILED_STATES.has(gateway.status) ? "FAILED" : "PROCESSING";
  // A late "processing" event must not undo a final state; only a reversal can undo PAID
  const result = await pool.query(
    `UPDATE payouts SET status = $2::varchar, gateway_payout_id = $3, failure_reason = $4, updated_at = NOW()
     WHERE payout_id = $1
       AND (gateway_payout_id IS NULL OR gateway_payout_id = $3)
       AND status <> $2::varchar
       AND NOT (status = 'PAID' AND $5::text <> 'reversed')
       AND NOT (status = 'FAILED' AND $2::varchar = 'PROCESSING')
     RETURNING trip_id, user_id, amount_paise;`,
    [payoutId, status, gateway.id, status === "FAILED" ? (gateway.status_details?.description ?? gateway.status) : null, gateway.status],
  );
  const row = result.rows[0];
  if (!row) return;
  await refreshTripStatus(row.trip_id);
  if (status === "PAID") {
    notify(row.user_id, row.trip_id, Number(row.amount_paise)).catch((e) => console.error("Payout email failed:", e.message));
  }
};

const sendPayout = async (payoutId: number): Promise<void> => {
  // Claiming the row first stops two workers from sending the same payout
  const claim = await pool.query(
    `UPDATE payouts p SET status = 'PROCESSING', updated_at = NOW()
     FROM payout_accounts a
     WHERE p.payout_id = $1 AND a.user_id = p.user_id AND p.status = 'PENDING'
     RETURNING p.amount_paise, p.attempt, a.fund_account_id, a.account_type;`,
    [payoutId],
  );
  const row = claim.rows[0];
  if (!row) return;

  try {
    const result = await createPayout({
      fundAccountId: row.fund_account_id,
      amountPaise: Number(row.amount_paise),
      mode: row.account_type === "vpa" ? "UPI" : "IMPS",
      referenceId: `leafsync-${payoutId}-${row.attempt}`,
      idempotencyKey: `leafsync-payout-${payoutId}-${row.attempt}`,
    });
    await applyPayoutStatus(payoutId, result);
    // applyPayoutStatus skips unchanged states, so keep the gateway id here
    await pool.query(`UPDATE payouts SET gateway_payout_id = $2 WHERE payout_id = $1;`, [payoutId, result.id]);
  } catch (error) {
    const code = axios.isAxiosError(error) ? error.response?.status : undefined;
    const definite = code !== undefined && code >= 400 && code < 500 && code !== 409 && code !== 429;
    // Unknown outcome: stay PENDING and reuse the same idempotency key
    await pool.query(`UPDATE payouts SET status = $2, failure_reason = $3, updated_at = NOW() WHERE payout_id = $1;`, [
      payoutId,
      definite ? "FAILED" : "PENDING",
      (error as Error).message,
    ]);
  }
};

export const processPayouts = async (tripId?: number): Promise<void> => {
  const pending = await pool.query(
    `SELECT payout_id FROM payouts WHERE status = 'PENDING' AND ($1::int IS NULL OR trip_id = $1) ORDER BY payout_id;`,
    [tripId ?? null],
  );
  for (const row of pending.rows) await sendPayout(row.payout_id);
};

export const retryFailedPayouts = async (tripId: number): Promise<void> => {
  await pool.query(
    `UPDATE payouts SET status = 'PENDING', attempt = attempt + 1, gateway_payout_id = NULL, updated_at = NOW()
     WHERE trip_id = $1 AND status = 'FAILED';`,
    [tripId],
  );
  await processPayouts(tripId);
};

// Catches anything a lost webhook or a crash left behind
export const reconcile = async (): Promise<void> => {
  const unpaid = await pool.query(
    `SELECT gateway_order_id FROM trips WHERE status = 'RECEIVED' AND gateway_order_id IS NOT NULL;`,
  );
  for (const { gateway_order_id: orderId } of unpaid.rows) {
    try {
      const captured = (await fetchOrderPayments(orderId)).find((p) => p.status === "captured");
      if (captured) {
        await inTransaction((c) => recordPayment(c, orderId, captured.id, captured.amount, captured.currency));
      }
    } catch (error) {
      console.error(`Reconciling order ${orderId} failed:`, (error as Error).message);
    }
  }

  await pool.query(
    `UPDATE payouts SET status = 'PENDING' WHERE status = 'PROCESSING' AND gateway_payout_id IS NULL
       AND updated_at < NOW() - INTERVAL '10 minutes';`,
  );
  const inFlight = await pool.query(
    `SELECT payout_id, gateway_payout_id FROM payouts WHERE status = 'PROCESSING' AND gateway_payout_id IS NOT NULL;`,
  );
  for (const row of inFlight.rows) {
    try {
      await applyPayoutStatus(row.payout_id, await fetchPayout(row.gateway_payout_id));
    } catch (error) {
      console.error(`Reconciling payout ${row.payout_id} failed:`, (error as Error).message);
    }
  }
  await processPayouts();
};
