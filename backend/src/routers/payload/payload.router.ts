import { Router } from "express";
import { verifyJWT } from "../../middlewares/auth.middleware.js";
import {
  dailyPayloadCreator,
  getPayloadVerifiedByDriver,
  updatePayloadStatus,
} from "../../controllers/payload/payload.controller.js";

const router = Router();

router.route("/create-daily-payload").post(verifyJWT, dailyPayloadCreator);
router
  .route("/update-payload-status/:payloadId")
  .patch(verifyJWT, updatePayloadStatus);

router
  .route("/get-payload-verified-by-driver/:payloadId")
  .get(verifyJWT, getPayloadVerifiedByDriver);

export { router as payloadRouter };
