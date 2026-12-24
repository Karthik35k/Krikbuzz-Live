import http from "node:http";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { createApp } from "./app.js";
import { wsHub } from "./ws/hub.js";
import { loadReplayBalls } from "./services/matchService.js";
import { matchSimulator } from "./simulator/matchSimulator.js";

async function bootstrap() {
  const app = createApp();
  const server = http.createServer(app);

  // Attach native WebSocket server on /ws?matchId=<id>&since=<seq>
  wsHub.attach(server, loadReplayBalls);

  // Ensure demo match exists and start simulator on boot
  try {
    await prisma.$connect();
    await matchSimulator.ensureDemoMatch(env.DEMO_MATCH_ID);
    if (env.ENABLE_SIMULATOR) {
      await matchSimulator.start(env.DEMO_MATCH_ID, env.SIMULATOR_INTERVAL_MS);
    }
  } catch (error) {
    console.error("Failed to initialize database or simulator:", error);
    process.exit(1);
  }

  server.listen(env.PORT, "0.0.0.0", () => {
    console.log(
      `Krikbuzz Live server running on http://localhost:${env.PORT} (WS: /ws, env: ${env.NODE_ENV})`
    );
  });

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    matchSimulator.stop();
    await wsHub.close();
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void bootstrap();
