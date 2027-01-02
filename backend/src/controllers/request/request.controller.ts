import { NextFunction, Request, Response } from "express";
import { asyncHandler } from "../../utilities/asyncHandler.util.js";
import { ApiError } from "../../utilities/ApiError.util.js";
import { redisClient } from "../../config/redis.config.js";
import { pool } from "../../config/db.config.js";
import { ApiResponse } from "../../utilities/ApiResponse.js";
import {
  assignDriverSchema,
  createRequestSchema,
  parse,
  updateRequestSchema,
} from "../../validation/schemas.js";
import { clearDriverRoute } from "../../services/cache.service.js";
import { PoolClient } from "pg";
import { assignNearestDriver } from "../../services/assignment.service.js";

type FactoryResponse = {
  manager_id: number;
  manager_name: string;
  ph_number: string;
  latitude: number;
  longitude: number;
  distance_km: number;
};

export const listOfAllNearByFactories = asyncHandler(
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    const userId = req.user?.userId;
    const userRole = req.user?.role;

    if (!userId || !userRole) {
      return next(new ApiError(401, "User is not authenticated"));
    }

    if (userRole !== "driver" && userRole !== "stg") {
      return next(
        new ApiError(
          403,
          "Only Drivers and STGs can search for nearby factories",
        ),
      );
    }

    const tableName = userRole === "driver" ? "driver" : "stg";

    const verificationQuery = await pool.query(
      `SELECT doc_verification_status FROM ${tableName} WHERE user_id = $1;`,
      [userId],
    );

    const userRecord = verificationQuery.rows[0];

    if (!userRecord || userRecord.doc_verification_status !== "VERIFIED") {
      return next(
        new ApiError(403, "User must be verified to make this request"),
      );
    }

    const cacheKey = `nearby_factories:${userId}`;
    const cachedData = await redisClient.get(cacheKey);

    if (cachedData) {
      try {
        const factories: FactoryResponse[] = JSON.parse(cachedData);
        return res
          .status(200)
          .json(
            new ApiResponse(
              200,
              factories,
              "Nearby factories retrieved from cache successfully",
            ),
          );
      } catch (err) {
        return next(
          new ApiError(500, "error while fetching data from redis", err as any),
        );
      }
    }

    const query = `
      SELECT 
        m.manager_id,
        u.name AS manager_name,
        u.ph_number,
        ST_Y(u.location::geometry) AS latitude,
        ST_X(u.location::geometry) AS longitude,
        ROUND(
          (ST_Distance(u.location::geography, target.location::geography) / 1000)::numeric, 
          2
        ) AS distance_km
      FROM manager m 
      JOIN users u ON m.user_id = u.user_id
      CROSS JOIN (
        SELECT location
        FROM users
        WHERE user_id = $1
      ) AS target
      WHERE m.doc_verification_status = 'VERIFIED'
      AND ST_DWithin(
        u.location::geography,
        target.location::geography,
        10000 
      )
      ORDER BY distance_km ASC;
    `;

    const result = await pool.query(query, [userId]);
    const factories: FactoryResponse[] = result.rows;

    // An empty list is not cached, so a newly verified factory shows up at once
    if (factories.length > 0) {
      await redisClient.setEx(cacheKey, 3600, JSON.stringify(factories));
    }

    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          factories,
          "Nearby factories retrieved successfully",
        ),
      );
  },
);

// Drivers and STGs ask to join a factory; only then can its manager accept them
export const createRequest = asyncHandler(
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    const userId = req.user?.userId;
    const userRole = req.user?.role;

    if (!userId || (userRole !== "driver" && userRole !== "stg")) {
      return next(new ApiError(403, "Only Drivers and STGs can send requests"));
    }

    const { managerId } = parse(createRequestSchema, req.body);
    const tableName = userRole === "driver" ? "driver" : "stg";

    const manager = await pool.query(
      `SELECT 1 FROM manager WHERE manager_id = $1 AND doc_verification_status = 'VERIFIED';`,
      [managerId],
    );
    if (!manager.rowCount) {
      return next(new ApiError(404, "Verified manager not found"));
    }

    const result = await pool.query(
      `UPDATE ${tableName}
       SET request_status = 'PENDING', requested_garden_manager_id = $1, updated_at = NOW()
       WHERE user_id = $2
         AND doc_verification_status = 'VERIFIED'
         AND (request_status IS NULL OR request_status = 'REJECTED')
       RETURNING request_status, requested_garden_manager_id;`,
      [managerId, userId],
    );

    if (!result.rowCount) {
      return next(
        new ApiError(
          409,
          "You must be verified and have no pending or accepted request",
        ),
      );
    }

    return res
      .status(201)
      .json(new ApiResponse(201, result.rows[0], "Request sent"));
  },
);

const getManagerId = async (userId: number): Promise<number> => {
  const result = await pool.query(
    `SELECT manager_id FROM manager WHERE user_id = $1 AND doc_verification_status = 'VERIFIED';`,
    [userId],
  );
  if (!result.rows[0]) {
    throw new ApiError(403, "Manager must be verified");
  }
  return result.rows[0].manager_id;
};

// // Assigns the nearest accepted driver (within 10 km) to an accepted STG
// const assignNearestDriver = async (
//   client: PoolClient,
//   stgUserId: number,
//   stgId: number,
//   managerId: number,
// ) => {
//   const nearest = await client.query(
//     `SELECT d.driver_id, d.user_id,
//             ST_Distance(u.location, t.location) AS distance_meters
//      FROM driver d
//      JOIN users u ON d.user_id = u.user_id
//      JOIN users t ON t.user_id = $1
//      WHERE d.doc_verification_status = 'VERIFIED'
//        AND d.request_status = 'ACCEPTED'
//        AND d.requested_garden_manager_id = $2
//        AND ST_DWithin(u.location, t.location, 10000)
//      ORDER BY distance_meters ASC
//      LIMIT 1;`,
//     [stgUserId, managerId],
//   );

//   const driver = nearest.rows[0];
//   if (!driver) return null;

//   const inserted = await client.query(
//     `INSERT INTO driver_stg_assignments (driver_id, stg_id, manager_id, distance, status)
//      VALUES ($1, $2, $3, $4, 'ACTIVE')
//      ON CONFLICT (stg_id) WHERE status = 'ACTIVE' DO NOTHING
//      RETURNING *;`,
//     [driver.driver_id, stgId, managerId, driver.distance_meters],
//   );

//   return inserted.rows[0]
//     ? { ...inserted.rows[0], driver_user_id: driver.user_id }
//     : null;
// };

const inTransaction = async <T>(
  work: (client: PoolClient) => Promise<T>,
): Promise<T> => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

export const updateRequestStatus = asyncHandler(
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    if (!req.user || req.user.role !== "manager") {
      return next(new ApiError(403, "Only managers can answer requests"));
    }

    const { userId, role, status } = parse(updateRequestSchema, req.body);
    const managerId = await getManagerId(req.user.userId);
    const tableName = role === "driver" ? "driver" : "stg";

    const data = await inTransaction(async (client) => {
      const updated = await client.query(
        `UPDATE ${tableName}
         SET request_status = $1, updated_at = NOW()
         WHERE user_id = $2
           AND requested_garden_manager_id = $3
           AND request_status = 'PENDING'
         RETURNING user_id, ${role}_id, request_status, requested_garden_manager_id;`,
        [status, userId, managerId],
      );

      const queryData = updated.rows[0];
      if (!queryData) {
        throw new ApiError(404, `No pending request from this ${role}`);
      }

      const assignedDriver =
        status === "ACCEPTED" && role === "stg"
          ? await assignNearestDriver(
              client,
              userId,
              queryData.stg_id,
              managerId,
            )
          : null;

      return { queryData, assignedDriver };
    });

    if (data.assignedDriver) {
      await clearDriverRoute(data.assignedDriver.driver_user_id);
    }

    return res.status(200).json(new ApiResponse(200, data, "Request updated"));
  },
);

export const assignDriver = asyncHandler(
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    if (!req.user || req.user.role !== "manager") {
      return next(new ApiError(403, "Only managers can assign drivers"));
    }

    const { stgUserId } = parse(assignDriverSchema, req.body);
    const managerId = await getManagerId(req.user.userId);

    const assignment = await inTransaction(async (client) => {
      const stg = await client.query(
        `SELECT stg_id FROM stg
         WHERE user_id = $1 AND requested_garden_manager_id = $2 AND request_status = 'ACCEPTED';`,
        [stgUserId, managerId],
      );
      if (!stg.rows[0]) {
        throw new ApiError(404, "No accepted STG found");
      }
      return assignNearestDriver(
        client,
        stgUserId,
        stg.rows[0].stg_id,
        managerId,
      );
    });

    if (!assignment) {
      return next(
        new ApiError(
          409,
          "STG already has an active driver, or none is nearby",
        ),
      );
    }

    await clearDriverRoute(assignment.driver_user_id);

    return res
      .status(201)
      .json(new ApiResponse(201, assignment, "Driver assigned"));
  },
);

export const listPendingRequests = asyncHandler(
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<Response | void> => {
    if (req.user?.role !== "manager") {
      return next(new ApiError(403, "Only managers can list requests"));
    }
    const managerId = await getManagerId(req.user.userId);
    const result = await pool.query(
      ["driver", "stg"]
        .map(
          (
            role,
          ) => `SELECT u.user_id AS "userId", '${role}' AS role, u.name, u.ph_number
            FROM ${role} r JOIN users u ON u.user_id = r.user_id
            WHERE r.requested_garden_manager_id = $1 AND r.request_status = 'PENDING'`,
        )
        .join(" UNION ALL "),
      [managerId],
    );
    return res
      .status(200)
      .json(new ApiResponse(200, result.rows, "Pending requests"));
  },
);
