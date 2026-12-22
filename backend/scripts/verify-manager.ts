// The review step for factory licences: run by whoever operates the platform.
import "../src/config/env.js";
import { pool } from "../src/config/db.config.js";

const [email, decision] = process.argv.slice(2);
const status = { approve: "VERIFIED", reject: "REJECTED" }[decision ?? ""];

if (!email || !status) {
  const pending = await pool.query(
    `SELECT u.email, u.name, m.factory_verification AS document
     FROM manager m JOIN users u ON u.user_id = m.user_id
     WHERE m.doc_verification_status = 'PENDING' AND m.factory_verification IS NOT NULL;`,
  );
  console.log("Usage: npm run verify-manager -- <email> approve|reject");
  console.log("Waiting for review:");
  console.table(pending.rows);
} else {
  const result = await pool.query(
    `UPDATE manager m SET doc_verification_status = $1, updated_at = NOW()
     FROM users u
     WHERE u.user_id = m.user_id AND u.email = $2 AND m.factory_verification IS NOT NULL;`,
    [status, email.toLowerCase()],
  );
  console.log(result.rowCount ? `${email}: ${status}` : "No uploaded document found for that manager");
  if (!result.rowCount) process.exitCode = 1;
}

await pool.end();
