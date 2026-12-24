import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { HttpError } from "../lib/errors.js";
import { type PredictionBucket, runsToBucket, scorePrediction } from "../lib/scoring.js";
import { wsHub } from "../ws/hub.js";

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactHits: number;
  adjacentHits: number;
  totalPredictions: number;
  settledPredictions: number;
}

export async function submitPrediction(input: {
  userId: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
}) {
  const match = await prisma.match.findUnique({
    where: { id: input.matchId },
    include: {
      innings: { where: { inningsNumber: input.innings } },
    },
  });

  if (!match) {
    throw new HttpError(404, `Match "${input.matchId}" not found`, "MATCH_NOT_FOUND");
  }

  if (input.over < 1 || input.over > match.totalOvers) {
    throw new HttpError(
      400,
      `Over must be between 1 and ${match.totalOvers}`,
      "INVALID_OVER"
    );
  }

  if (input.innings < match.currentInnings) {
    throw new HttpError(409, "Cannot predict on a completed innings", "INNINGS_COMPLETED");
  }

  const targetInnings = match.innings[0];
  if (targetInnings && targetInnings.status === "COMPLETED") {
    throw new HttpError(409, "Cannot predict on a completed innings", "INNINGS_COMPLETED");
  }

  // Mandatory lock rule: lock as soon as the FIRST delivery (legal or extra) of that over starts
  const existingBallInOver = await prisma.ball.findFirst({
    where: {
      matchId: input.matchId,
      innings: input.innings,
      over: input.over,
    },
    select: { id: true, seq: true },
  });

  if (existingBallInOver) {
    throw new HttpError(
      409,
      `Predictions for Innings ${input.innings}, Over ${input.over} are locked because the first delivery has already started.`,
      "PREDICTION_LOCKED"
    );
  }

  // One prediction per fan per over
  const existingPrediction = await prisma.prediction.findUnique({
    where: {
      userId_matchId_innings_over: {
        userId: input.userId,
        matchId: input.matchId,
        innings: input.innings,
        over: input.over,
      },
    },
  });

  if (existingPrediction) {
    throw new HttpError(
      409,
      `You have already submitted a prediction for Innings ${input.innings}, Over ${input.over}.`,
      "PREDICTION_DUPLICATE"
    );
  }

  const prediction = await prisma.prediction.create({
    data: {
      userId: input.userId,
      matchId: input.matchId,
      innings: input.innings,
      over: input.over,
      bucket: input.bucket,
      status: "PENDING",
    },
  });

  return prediction;
}

export async function getUserPredictions(matchId: string, userId: string) {
  return prisma.prediction.findMany({
    where: { matchId, userId },
    orderBy: [{ innings: "desc" }, { over: "desc" }],
  });
}

export async function getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
  const predictions = await prisma.prediction.findMany({
    where: { matchId },
    include: {
      user: { select: { id: true, name: true } },
    },
  });

  const statsMap = new Map<
    string,
    {
      userId: string;
      name: string;
      points: number;
      exactHits: number;
      adjacentHits: number;
      totalPredictions: number;
      settledPredictions: number;
    }
  >();

  for (const pred of predictions) {
    const entry = statsMap.get(pred.userId) ?? {
      userId: pred.userId,
      name: pred.user.name,
      points: 0,
      exactHits: 0,
      adjacentHits: 0,
      totalPredictions: 0,
      settledPredictions: 0,
    };

    entry.totalPredictions += 1;
    if (pred.status === "SETTLED") {
      entry.settledPredictions += 1;
      const pts = pred.points ?? 0;
      entry.points += pts;
      if (pts === 10) entry.exactHits += 1;
      else if (pts === 3) entry.adjacentHits += 1;
    }

    statsMap.set(pred.userId, entry);
  }

  const sorted = Array.from(statsMap.values()).sort(
    (a, b) =>
      b.points - a.points ||
      b.exactHits - a.exactHits ||
      b.adjacentHits - a.adjacentHits ||
      a.name.localeCompare(b.name)
  );

  return sorted.map((entry, idx) => ({
    rank: idx + 1,
    ...entry,
  }));
}

export async function settleOverPredictionsTx(
  tx: Prisma.TransactionClient,
  matchId: string,
  innings: number,
  over: number
): Promise<{ settledCount: number; actualRuns: number; actualBucket: PredictionBucket } | null> {
  const pending = await tx.prediction.findMany({
    where: {
      matchId,
      innings,
      over,
      status: "PENDING",
    },
  });

  const overAgg = await tx.ball.aggregate({
    where: { matchId, innings, over },
    _sum: { totalRuns: true },
    _count: { id: true },
  });

  if (overAgg._count.id === 0) {
    return null;
  }

  const actualRuns = overAgg._sum.totalRuns ?? 0;
  const actualBucket = runsToBucket(actualRuns);
  const now = new Date();

  for (const pred of pending) {
    const scored = scorePrediction(pred.bucket as PredictionBucket, actualRuns);
    await tx.prediction.update({
      where: { id: pred.id },
      data: {
        points: scored.points,
        actualRuns,
        actualBucket: scored.actualBucket,
        status: "SETTLED",
        settledAt: now,
      },
    });
  }

  return { settledCount: pending.length, actualRuns, actualBucket };
}

export async function broadcastLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
  const leaderboard = await getLeaderboard(matchId);
  wsHub.broadcast(matchId, {
    type: "leaderboard",
    matchId,
    leaderboard,
  });
  return leaderboard;
}
