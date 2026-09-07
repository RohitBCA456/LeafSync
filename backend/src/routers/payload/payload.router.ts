import { Router } from "express";
import { verifyJWT } from "../../middlewares/auth.middleware.js";
import {
  dailyPayloadCreator,
  updatePayloadStatus,
} from "../../controllers/payload/payload.controller.js";

const router = Router();

router.route("/create-daily-payload").post(verifyJWT, dailyPayloadCreator);
router
  .route("/update-payload-status/:payloadId")
  .patch(verifyJWT, updatePayloadStatus);

export { router as payloadRouter };
