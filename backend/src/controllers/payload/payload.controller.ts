import { NextFunction, Request, Response } from "express";
import { asyncHandler } from "../../utilities/asyncHandler.util.js";
import { ApiError } from "../../utilities/ApiError.util.js";
import { pool } from "../../config/db.config.js";
import { ApiResponse } from "../../utilities/ApiResponse.js";
import { role } from "../../types/auth.type.js";

type dailyPayloadRequest = {
  gross_weight: number;
  net_weight: number;
  quality_grade: "FINE" | "FINE_PLUS" | "STANDARD";
  status: "IN_TRANSIT" | "COLLECTED" | "DELIVERED";
  pluckingTime: string;
};

export const dailyPayloadCreator = asyncHandler(
  async (
    req: Request<{}, {}, dailyPayloadRequest>,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    const {
      gross_weight,
      net_weight,
      quality_grade = "STANDARD",
      status,
      pluckingTime,
    } = req.body;

    const userId = req.user?.userId;
    const userRole = req.user?.role as role;

    if (!userId || userRole !== "stg") {
      return next(new ApiError(401, "unathenticated user"));
    }

    if (
      !gross_weight ||
      !net_weight ||
      !quality_grade ||
      !status ||
      !pluckingTime
    ) {
      return next(new ApiError(400, "field(s) missing in request Body"));
    }

    const assignmentQuery = await pool.query(
      `
  SELECT 
    s.stg_id,
    dsa.assignment_id, 
    dsa.driver_id, 
    dsa.manager_id 
  FROM stg s
  JOIN driver_stg_assignments dsa ON s.stg_id = dsa.stg_id AND dsa.status = 'ACTIVE'
  WHERE s.user_id = $1
  LIMIT 1;
  `,
      [userId],
    );

    const assignment = assignmentQuery.rows[0];

    if (!assignment) {
      return next(new ApiError(404, "No active assignment found for this STG"));
    }

    const { assignment_id, driver_id, manager_id } = assignment;

    const insertQuery = await pool.query(
      `
      INSERT INTO daily_leaf_payloads(
      assignment_id,
      stg_id,
      driver_id,
      manager_id,
      gross_weight,
      net_weight,
      quality_grade,
      plucking_time,
      collected_at,
      status
      )
      VALUES($1, $2, $3, $4, $5, $6, $7, $8, NOW(), $9)
      RETURNING *;
      `,
      [
        assignment_id,
        assignment.stg_id,
        driver_id,
        manager_id,
        gross_weight,
        net_weight,
        quality_grade,
        pluckingTime,
        status,
      ],
    );

    return res
      .status(201)
      .json(
        new ApiResponse(
          201,
          insertQuery.rows[0],
          "Daily payload created successfully",
        ),
      );
  },
);

type updatePayloadStatusRequest = {
  status: "IN_TRANSIT" | "COLLECTED" | "DELIVERED";
};

export const updatePayloadStatus = asyncHandler(
  async (
    req: Request<{ payloadId?: number }, {}, updatePayloadStatusRequest>,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    const { payloadId } = req.params;
    const { status } = req.body;

    if (!payloadId || !status) {
      return next(new ApiError(400, "Payload ID and status are required"));
    }

    const userId: number = req.user!.userId;
    const userRole = req.user!.role as role;

    if (!userId || userRole !== "driver") {
      return next(new ApiError(401, "Unauthorized user"));
    }

    const updateQuery = await pool.query(
      `
      UPDATE daily_leaf_payloads 
      SET status = $1
      WHERE payload_id = $2 
        AND driver_id = (
          SELECT driver_id 
          FROM driver 
          WHERE user_id = $3
        )
      RETURNING *;
      `,
      [status.toUpperCase(), payloadId, userId],
    );

    if (updateQuery.rowCount === 0) {
      return next(new ApiError(404, "Payload not found"));
    }

    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          updateQuery.rows[0],
          "payload updated successfully",
        ),
      );
  },
);

export const getPayloadVerifiedByDriver = asyncHandler(
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    const userId: number = req.user!.userId;
    const userRole = req.user!.role as role;
    const { payloadId } = req.params;

    if (!userId || userRole !== "driver") {
      return next(new ApiError(401, "Unauthorized user"));
    }

    const payloadQuery = await pool.query(
      `
        UPDATE daily_leaf_payloads
        SET verified_by_driver = TRUE
        WHERE driver_id = (
          SELECT driver_id
          FROM driver
          WHERE user_id = $2) AND payload_id = $1
        RETURNING *;
      `,
      [payloadId, userId],
    );

    if (payloadQuery.rowCount === 0) {
      return next(new ApiError(404, "No payloads found for this driver"));
    }

    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          payloadQuery.rows[0],
          "payload verified by driver successfully",
        ),
      );
  },
);
