import type { Server as HttpServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { URL } from "node:url";

export interface BallEventPayload {
  type: "ball";
  seq: number;
  matchId: string;
  ballId: string;
  innings: number;
  displayInnings: number;
  over: number;
  ballInOver: number;
  legalBall: boolean;
  runsOffBat: number;
  extras: number;
  extraType: string;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  batter: string;
  bowler: string;
  dismissedBatter: string | null;
  isFour: boolean;
  isSix: boolean;
  summary: string;
  commentary?: string | null;
  commentaryProvider?: string | null;
  replayed?: boolean;
  createdAt: string;
  scoreboard?: {
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    target: number | null;
    requiredRunRate: number | null;
    battingTeam: string;
    bowlingTeam: string;
    currentInnings: number;
    displayInnings: number;
    currentOver: number;
    statusText: string;
    status: string;
    cycle: number;
    extras: number;
    wides: number;
    noBalls: number;
    fours: number;
    sixes: number;
  };
}

export type WsOutgoingMessage =
  | BallEventPayload
  | {
      type: "connected";
      matchId: string;
      since: number;
      latestSeq: number;
    }
  | {
      type: "replay_complete";
      matchId: string;
      replayedCount: number;
      lastSeq: number;
    }
  | {
      type: "commentary";
      matchId: string;
      ballId: string;
      seq: number;
      text: string;
      provider: string;
      createdAt: string;
    }
  | {
      type: "chat";
      matchId: string;
      message: {
        id: string;
        matchId: string;
        userId: string;
        userName: string;
        userRole: string;
        text: string;
        createdAt: string;
      };
    }
  | {
      type: "leaderboard";
      matchId: string;
      leaderboard: unknown[];
    }
  | {
      type: "prediction_locked";
      matchId: string;
      innings: number;
      over: number;
    }
  | {
      type: "prediction_settled";
      matchId: string;
      innings: number;
      over: number;
      actualRuns: number;
      actualBucket: string;
    }
  | {
      type: "error";
      message: string;
    }
  | {
      type: "pong";
      timestamp: number;
    };

export type ReplayBallLoader = (
  matchId: string,
  since: number
) => Promise<{ latestSeq: number; balls: BallEventPayload[] }>;

interface ClientState {
  ws: WebSocket;
  matchId: string;
  since: number;
  replaying: boolean;
  maxSentSeq: number;
  buffer: WsOutgoingMessage[];
  isAlive: boolean;
}

export class MatchWebSocketHub {
  private wss: WebSocketServer | null = null;
  private readonly rooms = new Map<string, Set<ClientState>>();
  private readonly allClients = new Set<ClientState>();
  private replayLoader: ReplayBallLoader | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;

  attach(server: HttpServer, replayLoader: ReplayBallLoader): void {
    this.replayLoader = replayLoader;
    this.wss = new WebSocketServer({
      server,
      path: "/ws",
      maxPayload: 64 * 1024,
    });

    this.wss.on("connection", (ws, req) => {
      void this.handleConnection(ws, req.url ?? "/ws");
    });

    // Heartbeat keeps proxies alive and cleans up dead sockets cleanly
    this.heartbeatTimer = setInterval(() => {
      for (const client of this.allClients) {
        if (!client.isAlive) {
          this.removeClient(client);
          try {
            client.ws.terminate();
          } catch {
            // ignore
          }
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          try {
            client.ws.ping();
          } catch {
            // ignore
          }
        }
      }
    }, 25_000);
    this.heartbeatTimer.unref?.();
  }

  private async handleConnection(ws: WebSocket, rawUrl: string): Promise<void> {
    const parsedUrl = new URL(rawUrl, "http://localhost");
    const matchId = parsedUrl.searchParams.get("matchId")?.trim() || "demo";
    const rawSince = parsedUrl.searchParams.get("since");
    const parsedSince = rawSince === null || rawSince === "" ? 0 : Number(rawSince);
    const since = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;

    // 1. Register client immediately in replaying mode BEFORE awaiting DB replay.
    //    Any live broadcast emitted while the DB query is running goes into client.buffer.
    const client: ClientState = {
      ws,
      matchId,
      since,
      replaying: true,
      maxSentSeq: since,
      buffer: [],
      isAlive: true,
    };

    this.addClient(client);

    ws.on("pong", () => {
      client.isAlive = true;
    });

    ws.on("message", (data) => {
      try {
        const text = data.toString();
        const msg = JSON.parse(text) as { type?: string };
        if (msg?.type === "ping") {
          this.safeSend(ws, { type: "pong", timestamp: Date.now() });
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on("close", () => {
      this.removeClient(client);
    });

    ws.on("error", () => {
      this.removeClient(client);
    });

    // 2. Load missed balls from PostgreSQL ordered by seq ASC
    try {
      const replay = this.replayLoader
        ? await this.replayLoader(matchId, since)
        : { latestSeq: 0, balls: [] };

      if (ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        return;
      }

      this.safeSend(ws, {
        type: "connected",
        matchId,
        since,
        latestSeq: replay.latestSeq,
      });

      let replayedCount = 0;
      for (const ball of replay.balls) {
        if (ball.seq <= client.maxSentSeq) continue;
        this.safeSend(ws, { ...ball, replayed: true });
        client.maxSentSeq = ball.seq;
        replayedCount += 1;
      }

      // 3. Flush buffered live events, deduplicating any ball seq already replayed
      while (client.buffer.length > 0) {
        const pending = client.buffer.shift();
        if (!pending) continue;
        if (pending.type === "ball") {
          if (pending.seq <= client.maxSentSeq) {
            continue;
          }
          client.maxSentSeq = pending.seq;
        }
        this.safeSend(ws, pending);
      }

      client.replaying = false;

      this.safeSend(ws, {
        type: "replay_complete",
        matchId,
        replayedCount,
        lastSeq: client.maxSentSeq,
      });
    } catch (error) {
      console.error(`WebSocket replay failed for match ${matchId}:`, error);
      client.replaying = false;
      this.safeSend(ws, {
        type: "error",
        message: "Failed to replay missed deliveries",
      });
      // Still flush buffer so client receives live feed
      while (client.buffer.length > 0) {
        const pending = client.buffer.shift();
        if (!pending) continue;
        if (pending.type === "ball") {
          if (pending.seq <= client.maxSentSeq) continue;
          client.maxSentSeq = pending.seq;
        }
        this.safeSend(ws, pending);
      }
    }
  }

  broadcast(matchId: string, message: WsOutgoingMessage): void {
    const clients = this.rooms.get(matchId);
    if (!clients || clients.size === 0) return;

    for (const client of clients) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        continue;
      }
      if (client.replaying) {
        client.buffer.push(message);
        continue;
      }
      if (message.type === "ball") {
        if (message.seq <= client.maxSentSeq) continue;
        client.maxSentSeq = message.seq;
      }
      this.safeSend(client.ws, message);
    }
  }

  getClientCount(matchId?: string): number {
    if (matchId) {
      return this.rooms.get(matchId)?.size ?? 0;
    }
    return this.allClients.size;
  }

  close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of this.allClients) {
      try {
        client.ws.close(1001, "Server shutting down");
      } catch {
        // ignore
      }
    }
    this.allClients.clear();
    this.rooms.clear();

    if (!this.wss) return Promise.resolve();
    return new Promise((resolve) => {
      this.wss?.close(() => {
        this.wss = null;
        resolve();
      });
    });
  }

  private addClient(client: ClientState): void {
    this.allClients.add(client);
    let room = this.rooms.get(client.matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(client.matchId, room);
    }
    room.add(client);
  }

  private removeClient(client: ClientState): void {
    this.allClients.delete(client);
    const room = this.rooms.get(client.matchId);
    if (room) {
      room.delete(client);
      if (room.size === 0) {
        this.rooms.delete(client.matchId);
      }
    }
  }

  private safeSend(ws: WebSocket, message: WsOutgoingMessage): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Socket closed mid-write; cleanup runs on close/error/heartbeat
    }
  }
}

export const wsHub = new MatchWebSocketHub();
