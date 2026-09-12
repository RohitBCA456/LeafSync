import { pool } from "../../config/db.config.js";
import { redisClient } from "../../config/redis.config.js";
import { getOptimizedDriverRoute } from "../../services/optimizedRouteFinder.js";
import { role } from "../../types/auth.type.js";
import { ApiError } from "../../utilities/ApiError.util.js";
import { ApiResponse } from "../../utilities/ApiResponse.js";
import { asyncHandler } from "../../utilities/asyncHandler.util.js";
import { Request, Response, NextFunction } from "express";

// export const fetchAllAllocatedStgs = asyncHandler(
//   async (
//     req: Request,
//     res: Response,
//     next: NextFunction,
//   ): Promise<Response | void> => {
//     const userId: number = req.user!.userId;
//     const userRole = req.user!.role as role;

//     if (!userId || userRole !== "driver") {
//       return next(new ApiError(401, "unathenticated user"));
//     }

//     const key = `allocated_stgs:${userId}`;
//     const cacheData = await redisClient.get(key);

//     if (cacheData) {
//       const parsed = JSON.parse(cacheData);
//       return res
//         .status(200)
//         .json(new ApiResponse(200, "list of all allocated stgs", parsed));
//     }

//     const fetchQuery = await pool.query(
//       `
//             SELECT
//                 s.stg_id,
//                 s.user_id AS stg_user_id,
//                 u.name AS stg_name,
//                 ST_X(u.location::geometry)::FLOAT AS longitude,
//                 ST_Y(u.location::geometry)::FLOAT AS latitude
//             FROM driver_stg_assignments dsa
//             JOIN driver d ON dsa.driver_id = d.driver_id
//             JOIN stg s ON dsa.stg_id = s.stg_id
//             JOIN users u ON s.user_id = u.user_id
//             WHERE d.user_id = $1
//                 AND dsa.status = 'ACTIVE';
//         `,
//       [userId],
//     );

//     if (fetchQuery.rowCount === 0) {
//       return next(new ApiError(404, "no stgs are assigned to this driver"));
//     }

//     const stgsArray: any[] = fetchQuery.rows;

//     await redisClient.set(key, JSON.stringify(stgsArray), { EX: 3400 });

//     return res
//       .status(200)
//       .json(
//         new ApiResponse(
//           200,
//           "list of all allocated stgs",
//           JSON.stringify(stgsArray),
//         ),
//       );
//   },
// );

export const updateDsaStatus = asyncHandler(
  async (
    req: Request<{ stgId?: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    const userId = req.user?.userId;
    const userRole = req.user?.role?.toLowerCase() as role;
    const { stgId } = req.params;

    if (!userId || !["driver", "manager"].includes(userRole)) {
      return next(
        new ApiError(401, "Unauthenticated user or unauthorized role"),
      );
    }

    if (!stgId) {
      return next(new ApiError(400, "STG ID parameter is required"));
    }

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
        await redisClient.del(`allocated_stgs:${userId}`);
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
          await redisClient.del(`allocated_stgs:${driverUserId}`);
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
    const userRole = req.user?.role as role;

    if (!userId || userRole !== "driver") {
      return next(new ApiError(401, "Unauthenticated user or invalid role"));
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

    return res.status(200).json(
      new ApiResponse(
        200,
        {
          allocatedStgs: stgsList,
          optimizedRoute,
        },
        "Optimized driver route retrieved successfully",
      ),
    );
  },
);
