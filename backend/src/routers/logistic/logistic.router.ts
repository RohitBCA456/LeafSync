import { Router } from "express";
import { verifyJWT } from "../../middlewares/auth.middleware.js";
import {
  getOptmizedRoute,
  getUnifiedDocs,
  updateDsaStatus,
} from "../../controllers/logisitic/logisitic.controller.js";

const router = Router();

router.route("/update-dsa-status/:stgId").patch(verifyJWT, updateDsaStatus);
router.route("/get-optimized-route").get(verifyJWT, getOptmizedRoute);
router.route("/get-unified-docs").get(verifyJWT, getUnifiedDocs);

export { router as logisticRouter };
