import { NextFunction, Request, Response } from "express";
import { asyncHandler } from "../../utilities/asyncHandler.util.js";
import { ApiError } from "../../utilities/ApiError.util.js";
import { pool } from "../../config/db.config.js";
import { ApiResponse } from "../../utilities/ApiResponse.js";
import { role } from "../../types/auth.type.js";
import {
  parse,
  payloadParamsSchema,
  payloadSchema,
  payloadStatusSchema,
  driverPayloadWeightSchema,
} from "../../validation/schemas.js";
import { clearUnifiedDocs } from "../../services/cache.service.js";

export const dailyPayloadCreator = asyncHandler(
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    const userId = req.user?.userId;
    const userRole = req.user?.role as role;

    if (!userId || userRole !== "stg") {
      return next(new ApiError(401, "unathenticated user"));
    }

    const {
      gross_weight,
      net_weight,
      quality_grade,
      status,
      pluckingTime,
    } = parse(payloadSchema, req.body);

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

// Status only moves forward, one step at a time
const PREVIOUS_STATUS = { COLLECTED: "IN_TRANSIT", DELIVERED: "COLLECTED" } as const;

export const updatePayloadStatus = asyncHandler(
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    const userId: number = req.user!.userId;
    const userRole = req.user!.role as role;

    if (!userId || userRole !== "driver") {
      return next(new ApiError(403, "Unauthorized user"));
    }

    const { payloadId } = parse(payloadParamsSchema, req.params);
    const { status } = parse(payloadStatusSchema, req.body);

    const updateQuery = await pool.query(
      `
      UPDATE daily_leaf_payloads
      SET status = $1::status,
          gross_weight = CASE WHEN $1::status = 'COLLECTED' THEN driver_gross_weight ELSE gross_weight END,
          net_weight = CASE WHEN $1::status = 'COLLECTED' THEN driver_net_weight ELSE net_weight END
      WHERE payload_id = $2
        AND status = $4
        AND driver_id = (SELECT driver_id FROM driver WHERE user_id = $3)
        AND ($1::status <> 'COLLECTED' OR (
          verified_by_driver = TRUE
          AND driver_gross_weight IS NOT NULL
          AND driver_net_weight IS NOT NULL
        ))
      RETURNING *;
      `,
      [status, payloadId, userId, PREVIOUS_STATUS[status]],
    );

    if (updateQuery.rowCount === 0) {
      return next(new ApiError(409, "Payload not found or status change not allowed"));
    }

    await clearUnifiedDocs(updateQuery.rows[0].manager_id);

    return res
      .status(200)
      .json(
        new ApiResponse(200, updateQuery.rows[0], "payload updated successfully"),
      );
  },
);

export const confirmPayloadWeight = asyncHandler(
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    const userId: number = req.user!.userId;
    const userRole = req.user!.role as role;
    if (!userId || userRole !== "driver") {
      return next(new ApiError(403, "Unauthorized user"));
    }

    const { payloadId } = parse(payloadParamsSchema, req.params);
    const { gross_weight, net_weight } = parse(
      driverPayloadWeightSchema,
      req.body,
    );

    const payloadQuery = await pool.query(
      `
        UPDATE daily_leaf_payloads
        SET driver_gross_weight = $2,
            driver_net_weight = $3,
            verified_by_driver = TRUE
        WHERE driver_id = (
          SELECT driver_id
          FROM driver
          WHERE user_id = $4) AND payload_id = $1
          AND status = 'IN_TRANSIT'
        RETURNING *;
      `,
      [payloadId, gross_weight, net_weight, userId],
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
          "driver weight recorded successfully",
        ),
      );
  },
);
