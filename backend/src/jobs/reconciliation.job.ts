import { redisClient } from "../config/redis.config.js";
import { reconcile } from "../services/payout.service.js";

const INTERVAL_MS = 30 * 60 * 1000;

export const startReconciliation = () => {
  if (!process.env.RAZORPAY_KEY_ID) return;
  setInterval(async () => {
    try {
      // Only one server instance runs each round
      const lock = await redisClient.set("lock:reconcile", "1", { NX: true, PX: INTERVAL_MS - 1000 });
      if (lock) await reconcile();
    } catch (error) {
      console.error("Reconciliation failed:", (error as Error).message);
    }
  }, INTERVAL_MS).unref();
};
