import { Router } from "express";
import { verifyJWT } from "../../middlewares/auth.middleware.js";
import {
  listOfAllNearByFactories,
  createRequest,
  assignDriver,
  updateRequestStatus,
  listPendingRequests,
} from "../../controllers/request/request.controller.js";

const router = Router();

router.route("/list-nearby-factories").get(verifyJWT, listOfAllNearByFactories);
router.route("/update-request-status").post(verifyJWT, updateRequestStatus);

router.route("/pending").get(verifyJWT, listPendingRequests);
router.route("/create").post(verifyJWT, createRequest);
router.route("/assign-driver").post(verifyJWT, assignDriver);

export { router as requestRouter };
