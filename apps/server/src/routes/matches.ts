import { Router } from "express";
import { z } from "zod";
import { ExtraType, Role } from "@prisma/client";
import { asyncHandler } from "../middleware/errorHandler.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { getBallsSince, getMatchById, listMatches } from "../services/matchService.js";
import {
  getLeaderboard,
  getUserPredictions,
  submitPrediction,
} from "../services/predictionService.js";
import { getChatMessages, postChatMessage } from "../services/chatService.js";
import { askMatch } from "../ai/askMatch.js";
import { matchSimulator } from "../simulator/matchSimulator.js";

const router = Router();

const predictionSchema = z.object({
  innings: z.coerce.number().int().min(1).max(1000),
  over: z.coerce.number().int().min(1).max(50),
  bucket: z.enum(["0-5", "6-10", "11+"]),
});

const chatSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(500, "Message must be at most 500 characters"),
});

const askSchema = z.object({
  question: z
    .string()
    .trim()
    .min(2, "Question must be at least 2 characters")
    .max(400, "Question must be at most 400 characters"),
});

const simulateSchema = z
  .object({
    action: z
      .enum(["step", "pause", "resume", "burst", "reset_match"])
      .optional()
      .default("step"),
    count: z.coerce.number().int().min(1).max(12).optional().default(1),
    extraType: z.nativeEnum(ExtraType).optional(),
    runsOffBat: z.coerce.number().int().min(0).max(6).optional(),
    extras: z.coerce.number().int().min(0).max(6).optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.string().max(40).optional(),
  })
  .optional()
  .default({ action: "step", count: 1 });

router.get(
  "/",
  asyncHandler(async (_req, res) => {
    const matches = await listMatches();
    res.status(200).json({ matches });
  })
);

router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const match = await getMatchById(String(req.params.id));
    res.status(200).json({ match });
  })
);

router.get(
  "/:id/balls",
  asyncHandler(async (req, res) => {
    const matchId = String(req.params.id);
    const exists = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!exists) {
      throw new HttpError(404, `Match "${matchId}" not found`, "MATCH_NOT_FOUND");
    }

    const rawSince = req.query.since;
    let since = 0;
    if (rawSince !== undefined && rawSince !== "") {
      const parsed = Number(rawSince);
      if (!Number.isInteger(parsed) || parsed < 0) {
        throw new HttpError(400, "Query parameter 'since' must be a non-negative integer", "INVALID_SINCE");
      }
      since = parsed;
    }

    const balls = await getBallsSince(matchId, since);
    res.status(200).json({ balls });
  })
);

router.post(
  "/:id/predictions",
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = predictionSchema.parse(req.body);
    const prediction = await submitPrediction({
      userId: req.user!.userId,
      matchId: String(req.params.id),
      innings: body.innings,
      over: body.over,
      bucket: body.bucket,
    });
    res.status(201).json({ prediction });
  })
);

router.get(
  "/:id/predictions",
  requireAuth,
  asyncHandler(async (req, res) => {
    const predictions = await getUserPredictions(String(req.params.id), req.user!.userId);
    res.status(200).json({ predictions });
  })
);

router.get(
  "/:id/leaderboard",
  asyncHandler(async (req, res) => {
    const matchId = String(req.params.id);
    const exists = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!exists) {
      throw new HttpError(404, `Match "${matchId}" not found`, "MATCH_NOT_FOUND");
    }
    const leaderboard = await getLeaderboard(matchId);
    res.status(200).json({ matchId, leaderboard });
  })
);

router.get(
  "/:id/chat",
  asyncHandler(async (req, res) => {
    const limit = req.query.limit ? Number(req.query.limit) : 100;
    const messages = await getChatMessages(String(req.params.id), Number.isFinite(limit) ? limit : 100);
    res.status(200).json({ messages });
  })
);

router.post(
  "/:id/chat",
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = chatSchema.parse(req.body);
    try {
      const message = await postChatMessage({
        matchId: String(req.params.id),
        userId: req.user!.userId,
        text: body.text,
      });
      res.status(201).json({ message });
    } catch (error) {
      if (error instanceof HttpError && error.statusCode === 429) {
        const retryAfter =
          typeof error.details === "object" &&
          error.details !== null &&
          "retryAfterSeconds" in error.details
            ? String((error.details as { retryAfterSeconds: number }).retryAfterSeconds)
            : "2";
        res.setHeader("Retry-After", retryAfter);
      }
      throw error;
    }
  })
);

router.post(
  "/:id/ask",
  asyncHandler(async (req, res) => {
    const body = askSchema.parse(req.body);
    const matchId = String(req.params.id);
    const exists = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!exists) {
      throw new HttpError(404, `Match "${matchId}" not found`, "MATCH_NOT_FOUND");
    }
    const result = await askMatch(matchId, body.question);
    res.status(200).json({
      answer: result.answer,
      grounded: result.grounded,
      refused: result.refused,
      provider: result.provider,
    });
  })
);

router.post(
  "/:id/simulate",
  requireAuth,
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const matchId = String(req.params.id);
    const exists = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!exists) {
      throw new HttpError(404, `Match "${matchId}" not found`, "MATCH_NOT_FOUND");
    }

    const body = simulateSchema.parse(req.body ?? {});

    if (body.action === "pause") {
      const updated = await matchSimulator.setPaused(matchId, true);
      res.status(200).json({ status: "paused", match: updated });
      return;
    }

    if (body.action === "resume") {
      const updated = await matchSimulator.setPaused(matchId, false);
      res.status(200).json({ status: "resumed", match: updated });
      return;
    }

    if (body.action === "reset_match") {
      const updated = await matchSimulator.startNewMatchCycle(matchId);
      res.status(200).json({ status: "new_cycle_started", cycle: updated.cycle, matchId });
      return;
    }

    const count = body.action === "burst" ? body.count : 1;
    const balls = [];
    for (let i = 0; i < count; i++) {
      const ball = await matchSimulator.generateNextBall(matchId, {
        extraType: body.extraType,
        runsOffBat: body.runsOffBat,
        extras: body.extras,
        isWicket: body.isWicket,
        wicketType: body.wicketType,
      });
      balls.push(ball);
    }

    res.status(200).json({
      status: "ok",
      generated: balls.length,
      ball: balls[balls.length - 1],
      balls,
    });
  })
);

export const matchesRouter = router;
