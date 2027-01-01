import "./src/config/env.js";
import { pool } from "./src/config/db.config.js";
import { connectRedis } from "./src/config/redis.config.js";
import { server, io } from "./app.js";
import { registerRealtime } from "./src/services/realTimecoord.js";

import { startReconciliation } from "./src/jobs/reconciliation.job.js";

const PORT = Number(process.env.PORT) || 5000;

registerRealtime(io);

async function startServer() {
  try {
    const client = await pool.connect();
    client.release();
    console.log(`Database connected successfully!`);

    await connectRedis();
    startReconciliation();

    server.listen(PORT, () => {
      console.log(`Server is listening on port: ${PORT}`);
    });

    server.on("error", (error: Error) => {
      console.error(`Error while starting the server:`, error);
      process.exit(1);
    });
  } catch (error) { 
    console.error(`Failed to initialize application services:`, error);
    process.exit(1);
  }
}

startServer();