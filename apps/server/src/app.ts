import express from "express";
import cors from "cors";
import helmet from "helmet";
import { getAllowedOrigins } from "./config/env.js";
import { authRouter } from "./routes/auth.js";
import { matchesRouter } from "./routes/matches.js";
import { errorHandler } from "./middleware/errorHandler.js";

export function createApp() {
  const app = express();
  const allowedOrigins = getAllowedOrigins();

  app.set("trust proxy", 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );

  const corsOptions: cors.CorsOptions = {
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      const normalized = origin.trim().replace(/\/+$/, "").toLowerCase();
      if (
        allowedOrigins.includes("*") ||
        allowedOrigins.includes(normalized) ||
        (process.env.NODE_ENV !== "production" &&
          /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalized))
      ) {
        callback(null, true);
        return;
      }
      if (process.env.NODE_ENV !== "test") {
        console.warn(
          `CORS blocked origin "${origin}". Allowed origins: [${allowedOrigins.join(", ")}]`
        );
      }
      callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    optionsSuccessStatus: 204,
  };

  app.use(cors(corsOptions));
  app.options("*", cors(corsOptions));

  app.use(express.json({ limit: "256kb" }));

  // Exact required health contract: GET /api/health → {"status":"ok"}
  app.get("/api/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/matches", matchesRouter);

  // 404 handler for unknown routes
  app.use((req, res) => {
    res.status(404).json({
      error: `Route ${req.method} ${req.path} not found`,
      code: "NOT_FOUND",
    });
  });

  app.use(errorHandler);

  return app;
}
