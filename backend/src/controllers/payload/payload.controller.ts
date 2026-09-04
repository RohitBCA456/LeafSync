import { NextFunction, Request, Response } from "express";
import { asyncHandler } from "../../utilities/asyncHandler.util.js";
import { ApiError } from "../../utilities/ApiError.util.js";
import { pool } from "../../config/db.config.js";
import { ApiResponse } from "../../utilities/ApiResponse.js";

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
    const userRole = req.user?.role;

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
