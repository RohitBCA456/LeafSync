import { Request, Response } from "express";
import crypto from "crypto";
import { asyncHandler } from "../../utilities/asyncHandler.util.js";
import { ApiError } from "../../utilities/ApiError.util.js";
import { ApiResponse } from "../../utilities/ApiResponse.js";
import { pool } from "../../config/db.config.js";
import { inTransaction } from "../../utilities/transaction.util.js";
import { parse, payoutAccountSchema } from "../../validation/schemas.js";
import { safeEqual } from "../../services/signature.service.js";
import { createContact, createFundAccount } from "../../services/razorpay.service.js";
import { applyPayoutStatus, processPayouts, recordPayment } from "../../services/payout.service.js";

export const razorpayWebhook = asyncHandler(async (req: Request, res: Response) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) throw new ApiError(503, "Webhooks are not configured");

  const signature = req.get("x-razorpay-signature") ?? "";
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody ?? Buffer.alloc(0);
  if (!safeEqual(crypto.createHmac("sha256", secret).update(rawBody).digest("hex"), signature)) {
    throw new ApiError(401, "Invalid webhook signature");
  }

  const event: string = req.body?.event ?? "";
  const eventId = req.get("x-razorpay-event-id") ?? crypto.createHash("sha256").update(rawBody).digest("hex");
  const seen = await pool.query(`SELECT 1 FROM webhook_events WHERE event_id = $1;`, [eventId]);
  if (seen.rowCount) return res.status(200).json(new ApiResponse(200, null, "Already processed"));

  const payment = req.body?.payload?.payment?.entity;
  const payout = req.body?.payload?.payout?.entity;

  if ((event === "payment.captured" || event === "order.paid") && payment?.order_id) {
    const tripId = await inTransaction((c) =>
      recordPayment(c, payment.order_id, payment.id, payment.amount, payment.currency),
    );
    if (tripId) {
      // Reply quickly; the reconciliation job picks up anything that fails here
      processPayouts(tripId).catch((e) => console.error("Payout processing failed:", e.message));
    }
  } else if (event.startsWith("payout.") && payout?.id) {
    const reference = /^leafsync-(\d+)-(\d+)$/.exec(payout.reference_id ?? "");
    const match = await pool.query(
      `SELECT payout_id FROM payouts
       WHERE gateway_payout_id = $1 OR (gateway_payout_id IS NULL AND payout_id = $2 AND attempt = $3);`,
      [payout.id, reference?.[1] ?? null, reference?.[2] ?? null],
    );
    if (match.rows[0]) await applyPayoutStatus(match.rows[0].payout_id, payout);
  }

  // Recorded last, so a failure above lets the gateway deliver the event again
  await pool.query(`INSERT INTO webhook_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING;`, [eventId]);
  return res.status(200).json(new ApiResponse(200, null, "Processed"));
});

export const savePayoutAccount = asyncHandler(async (req: Request, res: Response) => {
  const { userId, role } = req.user!;
  if (role !== "stg" && role !== "driver") throw new ApiError(403, "Only STGs and drivers receive payouts");
  const input = parse(payoutAccountSchema, req.body);

  const contact = await createContact(input.accountHolderName, `leafsync-user-${userId}`);
  const isVpa = "upiId" in input;
  const fund = await createFundAccount(
    contact.id,
    isVpa
      ? { account_type: "vpa", vpa: { address: input.upiId } }
      : {
          account_type: "bank_account",
          bank_account: { name: input.accountHolderName, ifsc: input.ifsc, account_number: input.accountNumber },
        },
  );
  const type = isVpa ? "vpa" : "bank_account";
  const hint = isVpa
    ? input.upiId.replace(/^(.{2}).*(@.*)$/, "$1***$2")
    : `${input.ifsc} ****${input.accountNumber.slice(-4)}`;

  await pool.query(
    `INSERT INTO payout_accounts (user_id, account_type, masked_hint, contact_id, fund_account_id)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (user_id) DO UPDATE SET account_type = $2, masked_hint = $3, contact_id = $4,
       fund_account_id = $5, updated_at = NOW();`,
    [userId, type, hint, contact.id, fund.id],
  );
  await pool.query(`UPDATE payouts SET status = 'PENDING' WHERE user_id = $1 AND status = 'ON_HOLD';`, [userId]);
  processPayouts().catch((e) => console.error("Payout processing failed:", e.message));

  return res.status(200).json(new ApiResponse(200, { accountType: type, account: hint }, "Payout account saved"));
});

export const myPayouts = asyncHandler(async (req: Request, res: Response) => {
  const result = await pool.query(
    `SELECT p.payout_id, p.trip_id, p.kind, p.status, p.amount_paise / 100.0 AS net_amount,
            t.settled_at, t.paid_at,
            ROUND(SUM(l.accepted_weight), 2) AS accepted_weight_kg
     FROM payouts p
     JOIN trips t ON t.trip_id = p.trip_id
     LEFT JOIN stg s ON s.user_id = p.user_id
     LEFT JOIN daily_leaf_payloads l ON l.trip_id = p.trip_id AND l.stg_id = s.stg_id
     WHERE p.user_id = $1
     GROUP BY p.payout_id, t.trip_id
     ORDER BY p.payout_id DESC LIMIT 100;`,
    [req.user!.userId],
  );
  return res.status(200).json(new ApiResponse(200, result.rows, "Payouts fetched"));
});
