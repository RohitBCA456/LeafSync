import type { Server, Socket } from "socket.io";
import cookieParser from "cookie-parser";
import { redisClient } from "../config/redis.config.js";
import { pool } from "../config/db.config.js";
import { TokenPayload, verifyAccessToken } from "../utilities/token.util.js";
import { locationSchema, tripSchema } from "../validation/schemas.js";

// A token from handshake.auth.token, or the signed accessToken cookie
const readToken = (socket: Socket): string | undefined => {
  if (typeof socket.handshake.auth?.token === "string")
    return socket.handshake.auth.token;

  const match = socket.handshake.headers.cookie?.match(
    /(?:^|;\s*)accessToken=([^;]+)/,
  );
  if (!match?.[1]) return undefined;

  const value = cookieParser.signedCookie(
    decodeURIComponent(match[1]),
    process.env.COOKIE_SECRET!,
  );
  return typeof value === "string" ? value : undefined;
};

// A trip is identified by the driver_id of the driver making it
const canWatch = async (
  user: TokenPayload,
  driverId: number,
): Promise<boolean> => {
  const queries = {
    driver: `SELECT 1 FROM driver WHERE driver_id = $1 AND user_id = $2;`,
    manager: `SELECT 1 FROM driver d JOIN manager m ON m.manager_id = d.requested_garden_manager_id
              WHERE d.driver_id = $1 AND m.user_id = $2 AND d.request_status = 'ACCEPTED';`,
    stg: `SELECT 1 FROM driver_stg_assignments a JOIN stg s ON s.stg_id = a.stg_id
          WHERE a.driver_id = $1 AND s.user_id = $2 AND a.status = 'ACTIVE';`,
  };
  const result = await pool.query(queries[user.role], [driverId, user.userId]);
  return Boolean(result.rowCount);
};

export const registerRealtime = (io: Server) => {
  io.use((socket, next) => {
    try {
      const token = readToken(socket);
      if (!token) throw new Error("missing token");
      socket.data.user = verifyAccessToken(token);
      next();
    } catch {
      next(new Error("Unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    const user: TokenPayload = socket.data.user;

    socket.on("join:trip", async (data: unknown) => {
      try {
        const parsed = tripSchema.safeParse(data);
        if (!parsed.success || !(await canWatch(user, parsed.data.tripId))) {
          socket.emit("trip:error", {
            message: "Not allowed to join this trip",
          });
          return;
        }
        await socket.join(`trip:${parsed.data.tripId}`);
        socket.emit("trip:joined", { tripId: parsed.data.tripId });
      } catch (error) {
        console.error("join:trip failed:", error);
      }
    });

    socket.on("driver:update_location", async (data: unknown) => {
      try {
        const parsed = locationSchema.safeParse(data);
        if (user.role !== "driver" || !parsed.success) return;

        // The driver's identity comes from the token, never from the message
        const result = await pool.query(
          `SELECT driver_id FROM driver WHERE user_id = $1;`,
          [user.userId],
        );
        const driverId: number | undefined = result.rows[0]?.driver_id;
        if (!driverId) return;

        const { latitude, longitude } = parsed.data;
        const timestamp = Date.now();

        await redisClient.geoAdd("driver:locations", {
          longitude,
          latitude,
          member: String(driverId),
        });
        await redisClient.hSet(`driver:telemetry:${driverId}`, {
          latitude,
          longitude,
          updateAt: timestamp,
        });

        // Stop sending to anyone who lost access after joining
        const room = `trip:${driverId}`;
        for (const watcher of await io.in(room).fetchSockets()) {
          if (await canWatch(watcher.data.user, driverId)) {
            watcher.emit("driver:location_updated", {
              driverId,
              latitude,
              longitude,
              timestamp,
            });
          } else {
            watcher.leave(room);
          }
        }
      } catch (error) {
        console.error("driver:update_location failed:", error);
      }
    });
  });
};
