import { prisma } from "../lib/prisma.js";
import { wsHub } from "../ws/hub.js";
import { generateWithGemini } from "./gemini.js";

export interface CommentaryInput {
  matchId: string;
  ballId: string;
  seq: number;
  overLabel: string;
  battingTeam: string;
  bowlingTeam: string;
  batter: string;
  bowler: string;
  runsOffBat: number;
  extras: number;
  extraType: string;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  scoreLabel: string;
}

export function buildDeterministicCommentary(input: CommentaryInput): string {
  const {
    overLabel,
    batter,
    bowler,
    runsOffBat,
    extras,
    extraType,
    totalRuns,
    isWicket,
    wicketType,
    scoreLabel,
  } = input;

  if (isWicket) {
    const dismissal = wicketType ? wicketType.toLowerCase() : "out";
    return `${overLabel}: WICKET! ${bowler} strikes as ${batter} departs (${dismissal}). Score moves to ${scoreLabel}.`;
  }

  if (extraType === "WIDE") {
    const extraText = totalRuns > 1 ? `${totalRuns} runs added` : "1 extra added";
    return `${overLabel}: Wide down the line from ${bowler} to ${batter}; ${extraText} (${scoreLabel}).`;
  }

  if (extraType === "NO_BALL") {
    const detail = runsOffBat > 0 ? `plus ${runsOffBat} off the bat` : "free hit coming up";
    return `${overLabel}: NO BALL by ${bowler} — overstepped, ${detail}. Total ${totalRuns} from the delivery (${scoreLabel}).`;
  }

  if (extraType === "BYE" || extraType === "LEG_BYE") {
    const label = extraType === "BYE" ? "bye" : "leg bye";
    return `${overLabel}: ${extras} ${label}${extras === 1 ? "" : "s"} taken as ${bowler} beats the bat of ${batter} (${scoreLabel}).`;
  }

  if (runsOffBat === 6) {
    return `${overLabel}: MASSIVE SIX! ${batter} launches ${bowler} cleanly over the ropes (${scoreLabel}).`;
  }

  if (runsOffBat === 4) {
    return `${overLabel}: CRACKING FOUR! ${batter} pierces the gap off ${bowler} for a boundary (${scoreLabel}).`;
  }

  if (runsOffBat === 0) {
    return `${overLabel}: Dot ball — tight line from ${bowler}, ${batter} plays it safely (${scoreLabel}).`;
  }

  if (runsOffBat === 1) {
    return `${overLabel}: ${batter} nudges ${bowler} into the gap for a single to rotate the strike (${scoreLabel}).`;
  }

  if (runsOffBat === 2) {
    return `${overLabel}: Good running! ${batter} picks up a brace off ${bowler} (${scoreLabel}).`;
  }

  return `${overLabel}: Hard-run ${runsOffBat} by ${batter} off ${bowler}, pushing the score to ${scoreLabel}.`;
}

export async function generateCommentaryLine(
  input: CommentaryInput
): Promise<{ text: string; provider: "gemini" | "deterministic" }> {
  const prompt = [
    "You are a concise, grounded cricket commentator.",
    "Write EXACTLY ONE energetic commentary sentence (max 28 words).",
    "Use ONLY the facts provided below. Do NOT invent players, stadiums, speeds, distances, or records.",
    `Facts: Over ${input.overLabel}, ${input.battingTeam} vs ${input.bowlingTeam}, bowler ${input.bowler}, batter ${input.batter}, runsOffBat=${input.runsOffBat}, extras=${input.extras} (${input.extraType}), totalRuns=${input.totalRuns}, isWicket=${input.isWicket}, wicketType=${input.wicketType ?? "none"}, score=${input.scoreLabel}.`,
  ].join("\n");

  const geminiText = await generateWithGemini(prompt, {
    timeoutMs: 4500,
    maxOutputTokens: 70,
    temperature: 0.4,
  });

  if (geminiText) {
    const oneLine = geminiText.replace(/\s+/g, " ").trim();
    if (oneLine.length >= 10 && oneLine.length <= 240) {
      return { text: oneLine, provider: "gemini" };
    }
  }

  return {
    text: buildDeterministicCommentary(input),
    provider: "deterministic",
  };
}

// Fire-and-forget asynchronous commentary generation so live ball broadcasts are never delayed
export function scheduleBallCommentary(input: CommentaryInput): void {
  void (async () => {
    try {
      const { text, provider } = await generateCommentaryLine(input);
      const saved = await prisma.commentary.upsert({
        where: { ballId: input.ballId },
        update: { text, provider },
        create: {
          matchId: input.matchId,
          ballId: input.ballId,
          seq: input.seq,
          text,
          provider,
        },
      });

      wsHub.broadcast(input.matchId, {
        type: "commentary",
        matchId: input.matchId,
        ballId: input.ballId,
        seq: input.seq,
        text: saved.text,
        provider: saved.provider,
        createdAt: saved.createdAt.toISOString(),
      });
    } catch (error) {
      console.error(`Async commentary error for seq ${input.seq}:`, error);
    }
  })();
}
