import { Router } from "express";
import { verifyJWT } from "../../middlewares/auth.middleware.js";
import {
  getOptmizedRoute,
  updateDsaStatus,
} from "../../controllers/logisitic/logisitic.controller.js";

const router = Router();

// router.route("/get-all-allocated-stgs").get(verifyJWT, fetchAllAllocatedStgs);
router.route("/update-dsa-status/:stgId").patch(verifyJWT, updateDsaStatus);
router.route("/get-optimized-route").get(verifyJWT, getOptmizedRoute);

export { router as logisticRouter };
