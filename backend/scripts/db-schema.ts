import "../src/config/env.js";
import { readFile } from "fs/promises";
import path from "path";
import { pool } from "../src/config/db.config.js";

const sql = await readFile(path.resolve(process.cwd(), "src/db/schema.sql"), "utf8");

try {
  await pool.query(sql);
  console.log("Schema created");
} finally {
  await pool.end();
}
