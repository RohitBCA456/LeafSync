import { Router } from "express";
import { verifyJWT } from "../../middlewares/auth.middleware.js";
import { myPayouts, razorpayWebhook, savePayoutAccount } from "../../controllers/payment/payment.controller.js";

const router = Router();

router.route("/webhook").post(razorpayWebhook);
router.route("/account").put(verifyJWT, savePayoutAccount);
router.route("/me").get(verifyJWT, myPayouts);

export { router as paymentRouter };
