import type { PoolClient } from "pg";
import { ApiError } from "../utilities/ApiError.util.js";

// PRD: stop adding pickups at 85% of the vehicle's capacity
export const ASSIGNMENT_CAPACITY_RATIO = 0.85;

// Weight already on a driver's truck: everything not yet delivered
export const loadSql = (driverRef: string) => `COALESCE((
  SELECT SUM(COALESCE(p.driver_gross_weight, p.gross_weight)) FROM daily_leaf_payloads p
  WHERE p.driver_id = ${driverRef} AND p.status <> 'DELIVERED'), 0)`;

// Assigns the nearest accepted driver (within 10 km) who has room, to an accepted STG
export const assignNearestDriver = async (
  client: PoolClient,
  stgUserId: number,
  stgId: number,
  managerId: number,
  extraKg = 0,
) => {
  const nearest = await client.query(
    `SELECT d.driver_id, d.user_id,
            ST_Distance(u.location, t.location) AS distance_meters
     FROM driver d
     JOIN users u ON d.user_id = u.user_id
     JOIN users t ON t.user_id = $1
     WHERE d.doc_verification_status = 'VERIFIED'
       AND d.request_status = 'ACCEPTED'
       AND d.requested_garden_manager_id = $2
       AND ST_DWithin(u.location, t.location, 10000)
       AND ${loadSql("d.driver_id")} + $3::numeric <= d.vehicle_capacity_kg * ${ASSIGNMENT_CAPACITY_RATIO}
       AND ${loadSql("d.driver_id")} < d.vehicle_capacity_kg * ${ASSIGNMENT_CAPACITY_RATIO}
     ORDER BY distance_meters ASC
     LIMIT 1;`,
    [stgUserId, managerId, extraKg],
  );

  const driver = nearest.rows[0];
  if (!driver) return null;

  const inserted = await client.query(
    `INSERT INTO driver_stg_assignments (driver_id, stg_id, manager_id, distance, status)
     VALUES ($1, $2, $3, $4, 'ACTIVE')
     ON CONFLICT (stg_id) WHERE status = 'ACTIVE' DO NOTHING
     RETURNING *;`,
    [driver.driver_id, stgId, managerId, driver.distance_meters],
  );

  return inserted.rows[0] ? { ...inserted.rows[0], driver_user_id: driver.user_id as number } : null;
};

// Returns the assignment a new batch should go to, moving the grower to
// another driver when the current truck is too full.
export const assignmentWithRoom = async (client: PoolClient, stgUserId: number, grossKg: number) => {
  const current = (
    await client.query(
      `SELECT s.stg_id, a.assignment_id, a.driver_id, a.manager_id, d.vehicle_capacity_kg, d.user_id AS driver_user_id
       FROM stg s
       JOIN driver_stg_assignments a ON a.stg_id = s.stg_id AND a.status = 'ACTIVE'
       JOIN driver d ON d.driver_id = a.driver_id
       WHERE s.user_id = $1
       FOR UPDATE OF d, a;`,
      [stgUserId],
    )
  ).rows[0];
  if (!current) throw new ApiError(404, "No active assignment found for this STG");

  const load = await client.query(`SELECT ${loadSql("$1")} AS kg;`, [current.driver_id]);
  if (Number(load.rows[0].kg) + grossKg <= Number(current.vehicle_capacity_kg) * ASSIGNMENT_CAPACITY_RATIO) {
    return { ...current, reassignedFrom: null as number | null };
  }

  await client.query(`UPDATE driver_stg_assignments SET status = 'CANCELLED' WHERE assignment_id = $1;`, [
    current.assignment_id,
  ]);
  const next = await assignNearestDriver(client, stgUserId, current.stg_id, current.manager_id, grossKg);
  if (!next) {
    throw new ApiError(409, "Assigned vehicle is at capacity and no other driver has room");
  }
  return { ...next, stg_id: current.stg_id, reassignedFrom: current.driver_user_id as number };
};
