import "../src/config/env.js";
import { readFile } from "fs/promises";
import path from "path";
import { pool } from "../src/config/db.config.js";

const migrationPath = path.resolve(
  process.cwd(),
  "src/db/migrations/20261222_security_hardening.sql",
);

try {
  await pool.query(await readFile(migrationPath, "utf8"));
  console.log("Security hardening migration applied");
} finally {
  await pool.end();
}