import axios from "axios";
import { ApiError } from "../utilities/ApiError.util.js";

const client = () => {
  const { RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET } = process.env;
  if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
    throw new ApiError(503, "Payment gateway is not configured");
  }
  return axios.create({
    baseURL: process.env.RAZORPAY_BASE_URL || "https://api.razorpay.com",
    auth: { username: RAZORPAY_KEY_ID, password: RAZORPAY_KEY_SECRET },
    timeout: 15000,
  });
};

export interface GatewayPayout {
  id: string;
  status: string;
  status_details?: { description?: string } | null;
}

export const createOrder = async (amountPaise: number, receipt: string) =>
  (await client().post<{ id: string }>("/v1/orders", { amount: amountPaise, currency: "INR", receipt })).data;

export const fetchOrderPayments = async (orderId: string) =>
  (
    await client().get<{ items: { id: string; status: string; amount: number; currency: string }[] }>(
      `/v1/orders/${encodeURIComponent(orderId)}/payments`,
    )
  ).data.items;

export const createContact = async (name: string, referenceId: string) =>
  (await client().post<{ id: string }>("/v1/contacts", { name, reference_id: referenceId, type: "vendor" })).data;

export const createFundAccount = async (
  contactId: string,
  details:
    | { account_type: "vpa"; vpa: { address: string } }
    | { account_type: "bank_account"; bank_account: { name: string; ifsc: string; account_number: string } },
) => (await client().post<{ id: string }>("/v1/fund_accounts", { contact_id: contactId, ...details })).data;

export const createPayout = async (input: {
  fundAccountId: string;
  amountPaise: number;
  mode: "UPI" | "IMPS";
  referenceId: string;
  idempotencyKey: string;
}) => {
  const account = process.env.RAZORPAYX_ACCOUNT_NUMBER;
  if (!account) throw new ApiError(503, "Payouts are not configured");
  return (
    await client().post<GatewayPayout>(
      "/v1/payouts",
      {
        account_number: account,
        fund_account_id: input.fundAccountId,
        amount: input.amountPaise,
        currency: "INR",
        mode: input.mode,
        purpose: "payout",
        queue_if_low_balance: true,
        reference_id: input.referenceId,
        narration: "LeafSync settlement",
      },
      { headers: { "X-Payout-Idempotency": input.idempotencyKey } },
    )
  ).data;
};

export const fetchPayout = async (id: string) =>
  (await client().get<GatewayPayout>(`/v1/payouts/${encodeURIComponent(id)}`)).data;
