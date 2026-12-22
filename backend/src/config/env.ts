import dotenv from "dotenv";
import path from "path";

// Imported first by every entry point, so variables exist before other modules read them.
dotenv.config({ path: path.resolve(process.cwd(), ".env"), quiet: true });

const required = ["ACCESS_TOKEN_SECRET", "REFRESH_TOKEN_SECRET", "COOKIE_SECRET"];
const missing = required.filter((name) => !process.env[name]?.trim());

if (missing.length > 0) {
  throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
}
