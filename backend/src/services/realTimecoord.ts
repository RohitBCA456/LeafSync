import { io } from "../../app.js";
import { redisClient } from "../config/redis.config.js";

io.on("connect", (socket) => {
  console.log("user connected to the socket server");

  socket.on("join:trip", ({ tripId }) => {
    socket.join(`trip:${tripId}`);
  });

  socket.on(`driver:update_location`, async (data) => {
    const { driverId, tripId, latitude, longitude } = data;

    await redisClient.GEOADD(`driver:locations`, {
      longitude,
      latitude,
      member: driverId,
    });

    await redisClient.hSet(`driver:telemetry:${driverId}`, {
      latitude,
      longitude,
      updateAt: Date.now(),
    });

    io.to(`trip:${tripId}`).emit(`driver:location_updated`, {
      driverId,
      latitude,
      longitude,
      timestamp: Date.now(),
    });
  });

  socket.on("disconnect", () => {
    console.log(`User disconnected: ${socket.id}`);
  });
});
