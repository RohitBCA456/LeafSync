import { Router } from "express";
import { verifyJWT } from "../../middlewares/auth.middleware.js";
import {
  dailyPayloadCreator,
  confirmPayloadWeight,
  updatePayloadStatus,
} from "../../controllers/payload/payload.controller.js";
import { getSigningKey, listPayloads, syncPayloads } from "../../controllers/payload/sync.controller.js";

const router = Router();

router.route("/").get(verifyJWT, listPayloads);
router.route("/signing-key").get(verifyJWT, getSigningKey);
router.route("/sync").post(verifyJWT, syncPayloads);

router.route("/create-daily-payload").post(verifyJWT, dailyPayloadCreator);
router
  .route("/update-payload-status/:payloadId")
  .patch(verifyJWT, updatePayloadStatus);

router
  .route("/confirm-payload-weight/:payloadId")
  .patch(verifyJWT, confirmPayloadWeight);

export { router as payloadRouter };
