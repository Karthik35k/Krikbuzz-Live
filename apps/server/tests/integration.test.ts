import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import WebSocket from "ws";
import bcrypt from "bcryptjs";
import { ExtraType, Role } from "@prisma/client";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { chatRateLimiter } from "../src/lib/rateLimiter.js";
import { wsHub, type WsOutgoingMessage } from "../src/ws/hub.js";
import { loadReplayBalls } from "../src/services/matchService.js";
import { MatchSimulator, matchSimulator } from "../src/simulator/matchSimulator.js";

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

interface RecordingWs {
  ws: WebSocket;
  messages: WsOutgoingMessage[];
  opened: Promise<void>;
  waitFor: (
    predicate: (messages: WsOutgoingMessage[]) => boolean,
    timeoutMs?: number
  ) => Promise<WsOutgoingMessage[]>;
}

function createRecordingWs(url: string): RecordingWs {
  const ws = new WebSocket(url);
  const messages: WsOutgoingMessage[] = [];
  const waiters: Array<{
    predicate: (msgs: WsOutgoingMessage[]) => boolean;
    resolve: (msgs: WsOutgoingMessage[]) => void;
    timer: NodeJS.Timeout;
  }> = [];

  // Attach message listener immediately so early replay frames are never dropped
  ws.on("message", (raw) => {
    const parsed = JSON.parse(raw.toString()) as WsOutgoingMessage;
    messages.push(parsed);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].predicate(messages)) {
        const w = waiters.splice(i, 1)[0];
        clearTimeout(w.timer);
        w.resolve([...messages]);
      }
    }
  });

  const opened = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });

  const waitFor = (
    predicate: (msgs: WsOutgoingMessage[]) => boolean,
    timeoutMs = 10000
  ): Promise<WsOutgoingMessage[]> => {
    if (predicate(messages)) {
      return Promise.resolve([...messages]);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((w) => w.timer === timer);
        if (idx !== -1) waiters.splice(idx, 1);
        reject(
          new Error(
            `Timed out waiting for WS messages. Got ${messages.length}: ${JSON.stringify(messages)}`
          )
        );
      }, timeoutMs);
      waiters.push({ predicate, resolve, timer });
    });
  };

  return { ws, messages, opened, waitFor };
}

describeIfDb("Krikbuzz Live Full-Stack Integration Tests", () => {
  const app = createApp();
  let server: http.Server;
  let port: number;
  let wsBase: string;
  let adminToken: string;
  let fan1Token: string;
  let fan2Token: string;

  beforeAll(async () => {
    await prisma.$connect();

    server = http.createServer(app);
    wsHub.attach(server, loadReplayBalls);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    port = (server.address() as AddressInfo).port;
    wsBase = `ws://127.0.0.1:${port}`;
  });

  beforeEach(async () => {
    chatRateLimiter.reset();
    // Clean DB state deterministically
    await prisma.commentary.deleteMany();
    await prisma.chatMessage.deleteMany();
    await prisma.prediction.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.user.deleteMany();

    await matchSimulator.ensureDemoMatch("demo");

    // Seed admin directly for RBAC testing
    const adminHash = await bcrypt.hash("AdminPass123!", 4);
    await prisma.user.create({
      data: {
        email: "admin@test.local",
        passwordHash: adminHash,
        name: "Test Admin",
        role: Role.ADMIN,
      },
    });

    const adminLogin = await request(app)
      .post("/api/auth/login")
      .send({ email: "admin@test.local", password: "AdminPass123!" });
    expect(adminLogin.status).toBe(200);
    adminToken = adminLogin.body.token;

    const fan1Signup = await request(app)
      .post("/api/auth/signup")
      .send({ email: "fan1@test.local", password: "Password123!", name: "Fan One" });
    expect(fan1Signup.status).toBe(201);
    expect(fan1Signup.body.user.role).toBe("FAN");
    fan1Token = fan1Signup.body.token;

    const fan2Signup = await request(app)
      .post("/api/auth/signup")
      .send({ email: "fan2@test.local", password: "Password123!", name: "Fan Two" });
    expect(fan2Signup.status).toBe(201);
    fan2Token = fan2Signup.body.token;
  });

  afterAll(async () => {
    matchSimulator.stop();
    await wsHub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  });

  it("exposes GET /api/health with exact {status:'ok'} contract", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("enforces auth signup/login validation and admin-only simulate RBAC", async () => {
    const dup = await request(app)
      .post("/api/auth/signup")
      .send({ email: "fan1@test.local", password: "Password123!", name: "Dup" });
    expect(dup.status).toBe(409);

    const badLogin = await request(app)
      .post("/api/auth/login")
      .send({ email: "fan1@test.local", password: "WrongPassword" });
    expect(badLogin.status).toBe(401);

    const unauthSim = await request(app).post("/api/matches/demo/simulate").send({});
    expect(unauthSim.status).toBe(401);

    const fanSim = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${fan1Token}`)
      .send({});
    expect(fanSim.status).toBe(403);

    const adminSim = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ action: "step", runsOffBat: 4, extraType: ExtraType.NONE });
    expect(adminSim.status).toBe(200);
    expect(adminSim.body.ball.seq).toBe(1);
    expect(adminSim.body.ball.runsOffBat).toBe(4);
  });

  it("keeps strictly increasing sequences across restarts, loops, and illegal balls", async () => {
    // 1. Wide (illegal ball)
    const wideRes = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ extraType: ExtraType.WIDE, runsOffBat: 0, extras: 1 });
    expect(wideRes.status).toBe(200);
    expect(wideRes.body.ball.seq).toBe(1);
    expect(wideRes.body.ball.legalBall).toBe(false);
    expect(wideRes.body.ball.scoreboard.overs).toBe("0.0");
    expect(wideRes.body.ball.scoreboard.runs).toBe(1);

    // 2. No-ball + 2 off bat (illegal ball)
    const nbRes = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ extraType: ExtraType.NO_BALL, runsOffBat: 2, extras: 1 });
    expect(nbRes.body.ball.seq).toBe(2);
    expect(nbRes.body.ball.legalBall).toBe(false);
    expect(nbRes.body.ball.scoreboard.overs).toBe("0.0");
    expect(nbRes.body.ball.scoreboard.runs).toBe(4);

    // 3. Simulate server restart by creating a brand new MatchSimulator instance
    const restartedSim = new MatchSimulator();
    await restartedSim.ensureDemoMatch("demo");
    const afterRestart = await restartedSim.generateNextBall("demo", {
      extraType: ExtraType.NONE,
      runsOffBat: 6,
      extras: 0,
      isWicket: false,
    });
    expect(afterRestart.seq).toBe(3);
    expect(afterRestart.legalBall).toBe(true);
    expect(afterRestart.scoreboard?.overs).toBe("0.1");
    expect(afterRestart.scoreboard?.runs).toBe(10);

    // 4. Loop to a new match cycle and verify seq still increases monotonically
    await restartedSim.startNewMatchCycle("demo");
    const afterLoop = await restartedSim.generateNextBall("demo", {
      extraType: ExtraType.NONE,
      runsOffBat: 1,
      extras: 0,
      isWicket: false,
    });
    expect(afterLoop.seq).toBe(4);
    expect(afterLoop.scoreboard?.runs).toBe(1);
    expect(afterLoop.scoreboard?.overs).toBe("0.1");
    expect(afterLoop.scoreboard?.cycle).toBe(2);

    const ballsRes = await request(app).get("/api/matches/demo/balls?since=1");
    expect(ballsRes.status).toBe(200);
    expect(ballsRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([2, 3, 4]);
  });

  it("enforces prediction uniqueness, locks on first delivery, and settles points + leaderboard", async () => {
    // Both fans predict Over 1 before any delivery
    const p1 = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 1, bucket: "6-10" });
    expect(p1.status).toBe(201);

    // Duplicate prediction rejected
    const p1Dup = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(p1Dup.status).toBe(409);

    const p2 = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan2Token}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(p2.status).toBe(201);

    // First delivery is a WIDE — must still lock Over 1 predictions immediately!
    await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ extraType: ExtraType.WIDE, runsOffBat: 0, extras: 1 });

    // Late prediction after first delivery is rejected with 409
    const adminPred = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(adminPred.status).toBe(409);

    // Complete 6 legal balls: 1+1+1+1+1+1 + 1 wide = 7 total runs → bucket "6-10"
    for (let i = 0; i < 6; i++) {
      await request(app)
        .post("/api/matches/demo/simulate")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ extraType: ExtraType.NONE, runsOffBat: 1, extras: 0, isWicket: false });
    }

    const lbRes = await request(app).get("/api/matches/demo/leaderboard");
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.leaderboard).toHaveLength(2);
    // Fan One predicted "6-10" (exact → 10 pts); Fan Two predicted "0-5" (adjacent → 3 pts)
    expect(lbRes.body.leaderboard[0].name).toBe("Fan One");
    expect(lbRes.body.leaderboard[0].points).toBe(10);
    expect(lbRes.body.leaderboard[1].name).toBe("Fan Two");
    expect(lbRes.body.leaderboard[1].points).toBe(3);
  });

  it("enforces chat moderation (422) and rate limit (429: 5 msgs / 10s)", async () => {
    // Moderation blocks abuse with 422 and does not persist
    const abuse = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${fan1Token}`)
      .send({ text: "you fucking idiot" });
    expect(abuse.status).toBe(422);

    const chatAfterAbuse = await request(app).get("/api/matches/demo/chat");
    expect(chatAfterAbuse.body.messages).toHaveLength(0);

    // Send 4 clean messages (note: blocked attempt consumed 1 slot in the 10s window)
    for (let i = 1; i <= 4; i++) {
      const ok = await request(app)
        .post("/api/matches/demo/chat")
        .set("Authorization", `Bearer ${fan1Token}`)
        .send({ text: `Great shot #${i}!` });
      expect(ok.status).toBe(201);
    }

    // 6th request within 10s hits HTTP 429
    const limited = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${fan1Token}`)
      .send({ text: "One too many!" });
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();

    // Independent user can still post
    const fan2Msg = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${fan2Token}`)
      .send({ text: "Hello from Fan Two!" });
    expect(fan2Msg.status).toBe(201);
  });

  it("answers Ask the Match using stored stats and refuses unsupported questions", async () => {
    await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ extraType: ExtraType.WIDE, runsOffBat: 0, extras: 1 });
    await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ extraType: ExtraType.NONE, runsOffBat: 4, extras: 0, isWicket: false });

    const scoreRes = await request(app)
      .post("/api/matches/demo/ask")
      .send({ question: "What is the current score and run rate?" });
    expect(scoreRes.status).toBe(200);
    expect(scoreRes.body.answer).toContain("5/0");
    expect(scoreRes.body.answer).toContain("0.1");
    expect(scoreRes.body.refused).toBe(false);

    const unsupportedRes = await request(app)
      .post("/api/matches/demo/ask")
      .send({ question: "What are the live betting odds and weather forecast?" });
    expect(unsupportedRes.status).toBe(200);
    expect(unsupportedRes.body.refused).toBe(true);
    expect(unsupportedRes.body.answer.toLowerCase()).toContain("outside the recorded match statistics");
  });

  it("replays missed balls in order on reconnect without gaps or duplicates", async () => {
    // Generate 3 balls before reconnect
    for (let i = 0; i < 3; i++) {
      await matchSimulator.generateNextBall("demo", {
        extraType: ExtraType.NONE,
        runsOffBat: i === 2 ? 4 : 1,
        extras: 0,
        isWicket: false,
      });
    }

    // Client reconnects with since=1 (should replay seq 2 and 3, then receive live seq 4)
    const client = createRecordingWs(`${wsBase}/ws?matchId=demo&since=1`);
    await client.opened;
    const replayedMsgs = await client.waitFor((msgs) =>
      msgs.some((m) => m.type === "replay_complete")
    );
    const replayedSeqs = replayedMsgs
      .filter((m): m is Extract<WsOutgoingMessage, { type: "ball" }> => m.type === "ball")
      .map((m) => m.seq);

    expect(replayedSeqs).toEqual([2, 3]);

    // Trigger live ball seq 4 and measure delivery latency (<1000ms)
    const livePromise = client.waitFor((msgs) =>
      msgs.some((m) => m.type === "ball" && m.seq === 4)
    );
    const start = Date.now();
    await matchSimulator.generateNextBall("demo", {
      extraType: ExtraType.NONE,
      runsOffBat: 6,
      extras: 0,
      isWicket: false,
    });
    const liveMsgs = await livePromise;
    const elapsedMs = Date.now() - start;

    expect(elapsedMs).toBeLessThan(1000);
    const ball4 = liveMsgs.find((m) => m.type === "ball" && m.seq === 4);
    expect(ball4).toBeDefined();

    client.ws.close();
  });

  it("supports 50 concurrent WebSocket clients receiving live balls cleanly", async () => {
    await matchSimulator.generateNextBall("demo", {
      extraType: ExtraType.NONE,
      runsOffBat: 1,
      extras: 0,
      isWicket: false,
    });

    const CLIENT_COUNT = 50;
    const clients = Array.from({ length: CLIENT_COUNT }, () =>
      createRecordingWs(`${wsBase}/ws?matchId=demo&since=0`)
    );
    await Promise.all(clients.map((c) => c.opened));

    // Wait for all 50 clients to finish initial replay (no messages lost even if replay beat Promise.all)
    await Promise.all(
      clients.map((c) => c.waitFor((msgs) => msgs.some((m) => m.type === "replay_complete")))
    );

    expect(wsHub.getClientCount("demo")).toBe(CLIENT_COUNT);

    // Broadcast live ball seq 2 to all 50 concurrent clients
    const waitAll = Promise.all(
      clients.map((c) => c.waitFor((msgs) => msgs.some((m) => m.type === "ball" && m.seq === 2)))
    );
    const start = Date.now();
    await matchSimulator.generateNextBall("demo", {
      extraType: ExtraType.NONE,
      runsOffBat: 6,
      extras: 0,
      isWicket: false,
    });
    const results = await waitAll;
    const broadcastElapsed = Date.now() - start;

    expect(results).toHaveLength(CLIENT_COUNT);
    expect(broadcastElapsed).toBeLessThan(1000);

    for (const c of clients) {
      c.ws.close();
    }
  });
});
