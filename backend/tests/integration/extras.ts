// Run after the Postman collection, with the API and mock server still up.
import "../../src/config/env.js";
import assert from "node:assert/strict";
import { io } from "socket.io-client";
import { pool } from "../../src/config/db.config.js";
import { connectRedis, redisClient } from "../../src/config/redis.config.js";
import { reconcile } from "../../src/services/payout.service.js";
import { generateAccessToken } from "../../src/utilities/token.util.js";

const API = `http://localhost:${process.env.PORT}`;
await connectRedis();

// 1. reconciliation: a paid order whose webhook never arrived, then in-flight payouts
const trip = (await pool.query(`SELECT trip_id, gateway_order_id FROM trips ORDER BY trip_id DESC LIMIT 1;`)).rows[0];
await pool.query(`DELETE FROM payouts WHERE trip_id = $1;`, [trip.trip_id]);
await pool.query(`UPDATE trips SET status = 'RECEIVED', gateway_payment_id = NULL, paid_at = NULL, settled_at = NULL WHERE trip_id = $1;`, [trip.trip_id]);
await fetch(`${process.env.RAZORPAY_BASE_URL}/__test/pay-order`, { method: "POST", body: JSON.stringify({ orderId: trip.gateway_order_id }) });
await reconcile();
await reconcile();
const state = (await pool.query(`SELECT status FROM trips WHERE trip_id = $1;`, [trip.trip_id])).rows[0];
assert.equal(state.status, "SETTLED");
console.log("PASS reconciliation settles a trip after a lost webhook");

// 2. socket.io tracking
const ids = (
  await pool.query(
    `SELECT d.driver_id, du.user_id AS driver_user, mu.user_id AS manager_user
     FROM driver d JOIN users du ON du.user_id = d.user_id
     JOIN manager m ON m.manager_id = d.requested_garden_manager_id
     JOIN users mu ON mu.user_id = m.user_id
     WHERE d.request_status = 'ACCEPTED' ORDER BY d.driver_id DESC LIMIT 1;`,
  )
).rows[0];
const connect = (userId: number, role: "driver" | "manager" | "stg") =>
  io(API, { auth: { token: generateAccessToken({ userId, role }) }, transports: ["websocket"] });
const next = (socket: ReturnType<typeof io>, event: string) =>
  new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), 3000);
    socket.once(event, (data) => (clearTimeout(timer), resolve(data)));
  });

const manager = connect(ids.manager_user, "manager");
const driver = connect(ids.driver_user, "driver");
const stranger = connect(999999, "stg");
manager.emit("join:trip", { tripId: ids.driver_id });
await next(manager, "trip:joined");
stranger.emit("join:trip", { tripId: ids.driver_id });
await next(stranger, "trip:error");
const update = next(manager, "driver:location_updated");
driver.emit("driver:update_location", { latitude: 27.47, longitude: 94.9 });
assert.equal((await update).driverId, ids.driver_id);
console.log("PASS socket tracking: manager receives updates, stranger is refused");

const anonymous = io(API, { transports: ["websocket"] });
await next(anonymous, "connect_error");
console.log("PASS socket tracking: connection without a token is refused");

for (const s of [manager, driver, stranger, anonymous]) s.close();
await redisClient.quit();
await pool.end();
