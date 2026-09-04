import { Router } from "express";
import { verifyJWT } from "../../middlewares/auth.middleware.js";
import { dailyPayloadCreator } from "../../controllers/payload/payload.controller.js";

const router = Router();

router.route("/create-daily-payload").post(verifyJWT, dailyPayloadCreator);

export { router as payloadRouter };