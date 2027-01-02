import { createServer } from "http";
import { Server } from "socket.io";
import express from "express";

import { validateSecurityEnv, env } from "./config/env";
import { lifafa } from "./routes/lifafa.routes";
import authRoutes from "./routes/auth.routes";
import adminRoutes from "./routes/admin.routes";
import { initializeSocket } from "./socket/socket";
import { startGameTimer } from "./services/gameTimer.service";
import analyticsRoutes from "./routes/analytics.routes";
import resultRoutes from "./routes/result.routes";
import betRoutes from "./routes/bet.routes";
import transferRoutes from "./routes/transfer.routes";
import walletRoutes from "./routes/wallet.routes";
import { rewards } from "./routes/rewards.routes";
import withdrawAgentRoutes from "./routes/withdrawAgent.routes";
import addMoneyAgentRoutes from "./routes/addMoneyAgent.routes";
import { applySecurityMiddleware } from "./middleware/security.middleware";
import { corsMiddleware } from "./middleware/cors.middleware";
import { httpsEnforcementMiddleware } from "./middleware/https.middleware";
import { requestTimeoutMiddleware } from "./middleware/timeout.middleware";
import { sanitizeInputMiddleware } from "./middleware/sanitize.middleware";
import { apiRateLimiter } from "./middleware/rateLimit.middleware";
import {
  errorHandlerMiddleware,
  notFoundMiddleware,
} from "./middleware/error.middleware";
import {
  bootstrapApplication,
  disconnectDatabase,
  logStartupDatabaseConfig,
} from "./services/bootstrap.service";
import { prisma } from "./config/prisma";
import { startAddMoneyExpiryJob } from "./services/addMoneyExpiry.service";
import {
  getAviatorUnavailableReason,
  initializeAviator,
  isAviatorEnabled,
} from "./services/aviator/aviatorAvailability.service";
import aviatorRoutes from "./routes/aviator.routes";
import timedGames, { startTimedGames } from "./routes/timedGames.routes";
import instantRoutes from "./routes/instant.routes";

validateSecurityEnv();
logStartupDatabaseConfig();

const app = express();

if (env.trustProxy) {
  app.set("trust proxy", 1);
}

applySecurityMiddleware(app);
// CORS must run before any middleware that can short-circuit the request
// (e.g. HTTPS enforcement), otherwise preflight responses may miss CORS headers.
app.use(corsMiddleware);
// Express 5 (path-to-regexp) does not accept "*" routes.
app.options(/.*/, corsMiddleware);
app.use(httpsEnforcementMiddleware);
app.use(requestTimeoutMiddleware);
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "100kb" }));
app.use(sanitizeInputMiddleware);
// app.use("/api", apiRateLimiter);

const httpServer = createServer(app);
const PORT = env.port;

const io = new Server(httpServer, {
  cors: {
    origin: env.corsOrigins(),
    credentials: env.corsCredentials,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
  },
});

initializeSocket(io);

app.use("/api/admin", adminRoutes);
app.use("/api/lifafa", lifafa);
app.use("/api/auth", authRoutes);
app.use("/api/bets", betRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/results", resultRoutes);
app.use("/api/transfers", transferRoutes);
app.use("/api/wallet", walletRoutes);
app.use("/api/rewards", rewards);
app.use("/api/agent", addMoneyAgentRoutes);
app.use("/api/withdraw-agent", withdrawAgentRoutes);
app.use("/api/aviator", aviatorRoutes);
app.use("/api/timed-games", timedGames);
app.use("/api/instant", instantRoutes);

app.get("/", (_req, res) => {
  res.send("Backend Running");
});

app.get("/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({
      ok: true,
      database: "connected",
      aviator: isAviatorEnabled()
        ? "enabled"
        : getAviatorUnavailableReason() ?? "disabled",
    });
  } catch {
    res.status(503).json({ ok: false, database: "disconnected" });
  }
});

app.use(notFoundMiddleware);
app.use(errorHandlerMiddleware);

const startServer = async (): Promise<void> => {
  await bootstrapApplication();
  startGameTimer();
  startTimedGames();
  startAddMoneyExpiryJob();
  await initializeAviator();

  httpServer.listen(PORT, () => {
    console.log(`Server running on ${PORT}`);
  });
};

void startServer().catch(async (error: unknown) => {
  console.error("Failed to start application:", error);
  await disconnectDatabase();
  process.exit(1);
});

httpServer.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    console.error(
      `Port ${PORT} is already in use. Stop the other process (e.g. lsof -i :${PORT}) or set PORT in .env.`
    );
    process.exit(1);
  }

  console.error("Server failed to start", error);
  process.exit(1);
});

const shutdown = async (signal: string) => {
  console.log(`Received ${signal}, shutting down...`);
  httpServer.close();
  await disconnectDatabase();
  process.exit(0);
};

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
