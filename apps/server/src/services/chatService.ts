import { prisma } from "../lib/prisma.js";
import { HttpError } from "../lib/errors.js";
import { chatRateLimiter } from "../lib/rateLimiter.js";
import { moderateChatMessage } from "../ai/moderation.js";
import { wsHub } from "../ws/hub.js";

export async function getChatMessages(matchId: string, limit = 100) {
  const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!match) {
    throw new HttpError(404, `Match "${matchId}" not found`, "MATCH_NOT_FOUND");
  }

  const messages = await prisma.chatMessage.findMany({
    where: { matchId },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(limit, 1), 200),
    include: {
      user: { select: { id: true, name: true, role: true } },
    },
  });

  return messages
    .reverse()
    .map((m) => ({
      id: m.id,
      matchId: m.matchId,
      userId: m.userId,
      userName: m.user.name,
      userRole: m.user.role,
      text: m.text,
      createdAt: m.createdAt.toISOString(),
    }));
}

export async function postChatMessage(input: {
  matchId: string;
  userId: string;
  text: string;
}) {
  const match = await prisma.match.findUnique({
    where: { id: input.matchId },
    select: { id: true },
  });
  if (!match) {
    throw new HttpError(404, `Match "${input.matchId}" not found`, "MATCH_NOT_FOUND");
  }

  // Enforce mandatory rate limit: max 5 messages per 10 seconds per user → HTTP 429
  const rateCheck = chatRateLimiter.check(`chat:${input.userId}`);
  if (!rateCheck.allowed) {
    throw new HttpError(
      429,
      `Rate limit exceeded: maximum 5 messages per 10 seconds. Try again in ${rateCheck.retryAfterSeconds}s.`,
      "RATE_LIMITED",
      { retryAfterSeconds: rateCheck.retryAfterSeconds }
    );
  }

  // AI moderation with deterministic fallback → HTTP 422 for abuse
  const moderation = await moderateChatMessage(input.text);
  if (!moderation.allowed) {
    throw new HttpError(
      422,
      moderation.reason || "Message rejected by moderation policy.",
      "MODERATION_BLOCKED",
      { provider: moderation.provider }
    );
  }

  const saved = await prisma.chatMessage.create({
    data: {
      matchId: input.matchId,
      userId: input.userId,
      text: input.text.trim(),
      moderated: true,
    },
    include: {
      user: { select: { id: true, name: true, role: true } },
    },
  });

  const payload = {
    id: saved.id,
    matchId: saved.matchId,
    userId: saved.userId,
    userName: saved.user.name,
    userRole: saved.user.role,
    text: saved.text,
    createdAt: saved.createdAt.toISOString(),
  };

  wsHub.broadcast(input.matchId, {
    type: "chat",
    matchId: input.matchId,
    message: payload,
  });

  return payload;
}
