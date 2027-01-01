import "../src/config/env.js";
import { readdir, readFile } from "fs/promises";
import path from "path";
import { pool } from "../src/config/db.config.js";

const dir = path.resolve(process.cwd(), "src/db/migrations");

try {
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    await pool.query(await readFile(path.join(dir, file), "utf8"));
    console.log(`Applied ${file}`);
  }
} finally {
  await pool.end();
}
