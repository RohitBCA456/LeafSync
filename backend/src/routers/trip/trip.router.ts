import { Router } from "express";
import { verifyJWT } from "../../middlewares/auth.middleware.js";
import { createTrip, getTrip, payTrip, receiveTrip, retryPayouts, scanTrip } from "../../controllers/trip/trip.controller.js";

const router = Router();

router.route("/").post(verifyJWT, createTrip);
router.route("/scan").post(verifyJWT, scanTrip);
router.route("/:tripId").get(verifyJWT, getTrip);
router.route("/:tripId/receive").post(verifyJWT, receiveTrip);
router.route("/:tripId/pay").post(verifyJWT, payTrip);
router.route("/:tripId/retry-payouts").post(verifyJWT, retryPayouts);

export { router as tripRouter };
