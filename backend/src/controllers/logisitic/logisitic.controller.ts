import { pool } from "../../config/db.config.js";
import { redisClient } from "../../config/redis.config.js";
import { getOptimizedDriverRoute } from "../../services/optimizedRouteFinder.js";
import { role } from "../../types/auth.type.js";
import { ApiError } from "../../utilities/ApiError.util.js";
import { ApiResponse } from "../../utilities/ApiResponse.js";
import { asyncHandler } from "../../utilities/asyncHandler.util.js";
import { Request, Response, NextFunction } from "express";

import { capacitySchema, parse, stgParamsSchema } from "../../validation/schemas.js";
import { clearDriverRoute, routeKey, unifiedDocsKey } from "../../services/cache.service.js";

const ROUTE_CACHE_TTL = 3600;

export const updateDsaStatus = asyncHandler(
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    const userId = req.user?.userId;
    const userRole = req.user?.role?.toLowerCase() as role;

    if (!userId || !["driver", "manager"].includes(userRole)) {
      return next(
        new ApiError(401, "Unauthenticated user or unauthorized role"),
      );
    }

    const { stgId } = parse(stgParamsSchema, req.params);

    let updateQuery;

    if (userRole === "driver") {
      updateQuery = await pool.query(
        `
        UPDATE driver_stg_assignments
        SET status = 'CANCELLED'
        WHERE stg_id = $1
          AND driver_id = (
            SELECT driver_id FROM driver WHERE user_id = $2
          ) 
          AND status = 'ACTIVE'
        RETURNING *;
        `,
        [stgId, userId],
      );

      if (updateQuery.rowCount && updateQuery.rowCount > 0) {
        await clearDriverRoute(userId);
      }
    } else {
      updateQuery = await pool.query(
        `
        UPDATE driver_stg_assignments
        SET status = 'COMPLETED'
        WHERE stg_id = $1
          AND manager_id = (
            SELECT manager_id FROM manager WHERE user_id = $2
          ) 
          AND status = 'ACTIVE'
        RETURNING *, (SELECT user_id FROM driver WHERE driver_id = driver_stg_assignments.driver_id) AS driver_user_id;
        `,
        [stgId, userId],
      );

      if (updateQuery.rowCount && updateQuery.rowCount > 0) {
        const driverUserId = updateQuery.rows[0].driver_user_id;
        if (driverUserId) {
          await clearDriverRoute(driverUserId);
        }
      }
    }

    if (!updateQuery || updateQuery.rowCount === 0) {
      return next(
        new ApiError(
          404,
          `No active assignment found for STG ID ${stgId} to update`,
        ),
      );
    }

    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          updateQuery.rows[0],
          "Assignment status updated successfully",
        ),
      );
  },
);

export const getOptmizedRoute = asyncHandler(
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    const userId = req.user?.userId;
    const userRole = req.user?.role;

    if (!userId || userRole !== "driver") {
      return next(new ApiError(401, "Unauthenticated user or invalid role"));
    }

    const cacheKey = routeKey(userId);

    try {
      const cachedRoute = await redisClient.get(cacheKey);

      if (cachedRoute) {
        return res
          .status(200)
          .json(
            new ApiResponse(
              200,
              JSON.parse(cachedRoute),
              "Optimized driver route retrieved successfully (from cache)",
            ),
          );
      }
    } catch (error) {
      console.error("Redis Cache Read Error:", error);
    }

    const dataQuery = await pool.query(
      `
      SELECT 
        d.driver_id,
        ST_X(du.location::geometry)::FLOAT AS driver_lng,
        ST_Y(du.location::geometry)::FLOAT AS driver_lat,
        ST_X(mu.location::geometry)::FLOAT AS manager_lng,
        ST_Y(mu.location::geometry)::FLOAT AS manager_lat,
        s.stg_id,
        su.name AS stg_name,
        ST_X(su.location::geometry)::FLOAT AS stg_lng,
        ST_Y(su.location::geometry)::FLOAT AS stg_lat
      FROM driver_stg_assignments dsa
      JOIN driver d ON dsa.driver_id = d.driver_id
      JOIN users du ON d.user_id = du.user_id
      JOIN manager m ON dsa.manager_id = m.manager_id
      JOIN users mu ON m.user_id = mu.user_id
      JOIN stg s ON dsa.stg_id = s.stg_id
      JOIN users su ON s.user_id = su.user_id
      WHERE d.user_id = $1 AND dsa.status = 'ACTIVE';
      `,
      [userId],
    );

    if (dataQuery.rowCount === 0) {
      return next(
        new ApiError(404, "No active STG assignments found for this driver"),
      );
    }

    const rows = dataQuery.rows;
    const driverId = rows[0].driver_id;

    const driver_location = {
      longitude: rows[0].driver_lng,
      latitude: rows[0].driver_lat,
    };

    const manager_location = {
      longitude: rows[0].manager_lng,
      latitude: rows[0].manager_lat,
    };

    const stgsList = rows.map((row) => ({
      stg_id: row.stg_id,
      name: row.stg_name,
      longitude: row.stg_lng,
      latitude: row.stg_lat,
    }));

    const stgsCoordinates = stgsList.map((stg) => ({
      longitude: stg.longitude,
      latitude: stg.latitude,
    }));

    const optimizedRoute = await getOptimizedDriverRoute(
      driver_location,
      stgsCoordinates,
      manager_location,
    );

    const responseData = {
      allocatedStgs: stgsList,
      optimizedRoute,
    };

    await pool.query(
      `
      INSERT INTO driver_routes (
        driver_id, 
        waypoint_order, 
        geometry, 
        distance_meters, 
        duration_seconds, 
        updated_at
      )
      VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, NOW())
      ON CONFLICT (driver_id) 
      DO UPDATE SET
        waypoint_order = EXCLUDED.waypoint_order,
        geometry = EXCLUDED.geometry,
        distance_meters = EXCLUDED.distance_meters,
        duration_seconds = EXCLUDED.duration_seconds,
        updated_at = NOW();
      `,
      [
        driverId,
        JSON.stringify(optimizedRoute.waypointOrder),
        JSON.stringify(optimizedRoute.geometry),
        optimizedRoute.distanceMeters,
        optimizedRoute.durationSeconds,
      ],
    );

    try {
      await redisClient.set(cacheKey, JSON.stringify(responseData), {
        EX: ROUTE_CACHE_TTL,
      });
    } catch (error) {
      console.error("Redis Cache Write Error:", error);
    }

    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          responseData,
          "Optimized driver route retrieved successfully",
        ),
      );
  },
);

export const getUnifiedDocs = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user!.userId;
    const userRole = req.user!.role as role;

    if (!userId || userRole !== "manager") {
      return next(
        new ApiError(401, "user is not authenticated or not a manager"),
      );
    }

    const managerIdQuery = await pool.query(
      `
        SELECT manager_id FROM 
        manager
        WHERE user_id = $1
      `,
      [userId],
    );

    const manager_id = managerIdQuery.rows[0]?.manager_id;
    if (!manager_id) {
      return next(new ApiError(404, "no valid docs found"));
    }

    const key = unifiedDocsKey(manager_id);

    const cachedDocs = await redisClient.get(key);

    if (cachedDocs) {
      return res
        .status(200)
        .json(
          new ApiResponse(
            200,
            JSON.parse(cachedDocs),
            "successfully fetched all the payloads under the manager (from cache)",
          ),
        );
    } else {
      const unifiedDocsQuery = await pool.query(
        `
       SELECT u.name, u.email, u.ph_number, s.stg_id, u.role,
              COUNT(*)::int AS payload_count,
              SUM(dlp.driver_net_weight) AS total_net_weight
        FROM daily_leaf_payloads dlp
      JOIN stg s ON dlp.stg_id = s.stg_id
      JOIN users u ON s.user_id = u.user_id
        WHERE dlp.manager_id = $1 
          AND dlp.status = 'COLLECTED'
        GROUP BY u.user_id, s.stg_id;
      `,
        [manager_id],
      );

      if (unifiedDocsQuery.rowCount === 0) {
        return next(new ApiError(404, "no valid docs found"));
      }

      await redisClient.set(key, JSON.stringify(unifiedDocsQuery.rows), {
        EX: ROUTE_CACHE_TTL,
      });

      return res
        .status(200)
        .json(
          new ApiResponse(
            200,
            unifiedDocsQuery.rows,
            "successfully fetched all the payloads under the manager",
          ),
        );
    }
  },
);

export const updateVehicleCapacity = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    if (req.user?.role !== "driver") {
      return next(new ApiError(403, "Only drivers have a vehicle"));
    }
    const { capacityKg } = parse(capacitySchema, req.body);
    const result = await pool.query(
      `UPDATE driver SET vehicle_capacity_kg = $1, updated_at = NOW() WHERE user_id = $2
       RETURNING vehicle_capacity_kg;`,
      [capacityKg, req.user.userId],
    );
    if (!result.rowCount) {
      return next(new ApiError(404, "Driver profile not found; verify your licence first"));
    }
    return res.status(200).json(new ApiResponse(200, result.rows[0], "Vehicle capacity updated"));
  },
);
