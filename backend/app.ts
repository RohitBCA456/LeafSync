import "./src/config/env.js";
import express, { NextFunction, Request, Response } from "express";
import cors from "cors";
import { CustomCorsOptions } from "./src/types/app.type.js";
import { userRouter } from "./src/routers/auth/users.auth.route.js";
import cookieParser from "cookie-parser";
import { verificationRouter } from "./src/routers/verification/verification.route.js";
import { managerVerificationRouter } from "./src/routers/verification/manager.verification.route.js";
import { requestRouter } from "./src/routers/request/request.route.js";
import { payloadRouter } from "./src/routers/payload/payload.router.js";
import { logisticRouter } from "./src/routers/logistic/logistic.router.js";
import http from "http";
import { tripRouter } from "./src/routers/trip/trip.router.js";
import { paymentRouter } from "./src/routers/payment/payment.router.js";
import { Server } from "socket.io";
import { enforceSameOrigin } from "./src/middlewares/csrf.middleware.js";

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: process.env.ORIGIN ?? "http://localhost:5500",
    methods: ["GET", "POST"],
    credentials: true,
  },
});

const corsOptions: CustomCorsOptions = {
  origin: process.env.ORIGIN ?? "http://localhost:5500",
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: true,
};

app.use(cors(corsOptions));
app.use(
  express.json({
    // Webhook signatures are computed over the exact bytes received
    verify: (req, _res, buf) => {
      (req as http.IncomingMessage & { rawBody?: Buffer }).rawBody = buf;
    },
  }),
);
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser(process.env.COOKIE_SECRET));
app.use(enforceSameOrigin);

app.use("/api/v1/users", userRouter);
app.use("/api/v1/verification", verificationRouter);
app.use("/api/v1/manager/verification", managerVerificationRouter);
app.use("/api/v1/request", requestRouter);
app.use("/api/v1/payload", payloadRouter);
app.use("/api/v1/logistic", logisticRouter);
app.use("/api/v1/trips", tripRouter);
app.use("/api/v1/payments", paymentRouter);

app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  // Two requests racing for the same unique value
  if (err.code === "23505") {
    res.status(409).json({ statusCode: 409, success: false, message: "Record already exists", errors: [] });
    return;
  }

  // body-parser and multer errors are the client's fault
  const statusCode = err.statusCode || (err.name === "MulterError" ? 400 : 500);

  // err.stack only: gateway errors carry credentials in their request config
  if (statusCode >= 500) console.error(err.stack ?? err.message);

  res.status(statusCode).json({
    statusCode,
    success: false,
    message: statusCode >= 500 ? "Internal Server Error" : err.message,
    errors: statusCode >= 500 ? [] : err.errors || [],
  });
});

export { app, server, io };
