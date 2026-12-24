import { prisma } from "../lib/prisma.js";
import {
  calculateRequiredRunRate,
  calculateRunRate,
  formatOvers,
} from "../lib/scoring.js";
import { generateWithGemini } from "./gemini.js";

export interface BatterStat {
  name: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
}

export interface BowlerStat {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
}

export interface OverSummary {
  over: number;
  runs: number;
  wickets: number;
  extras: number;
  legalBalls: number;
}

export interface GroundedMatchStats {
  matchId: string;
  title: string;
  venue: string;
  status: string;
  statusText: string;
  format: string;
  totalOvers: number;
  currentInnings: number;
  displayInnings: number;
  cycle: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRunRate: number | null;
  extras: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  fours: number;
  sixes: number;
  dotBalls: number;
  totalDeliveries: number;
  lastOver: OverSummary | null;
  highestOver: OverSummary | null;
  overSummaries: OverSummary[];
  topBatters: BatterStat[];
  topBowlers: BowlerStat[];
  recentWickets: Array<{ overLabel: string; batter: string; bowler: string; type: string | null }>;
  allInnings: Array<{
    inningsNumber: number;
    displayInnings: number;
    cycle: number;
    battingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
  }>;
  leaderboardTop: { name: string; points: number } | null;
}

const UNSUPPORTED_PATTERNS: RegExp[] = [
  /\b(weather|rain|temperature|humidity|forecast|climate)\b/i,
  /\b(bet|betting|odds|bookmaker|gamble|gambling|dream11|fantasy\s+pick)\b/i,
  /\b(who\s+will\s+win|predict\s+the\s+winner|chance\s+of\s+winning|win\s+probability|guaranteed\s+winner)\b/i,
  /\b(injury|injured|fitness|medical|surgery)\b/i,
  /\b(net\s+worth|salary|wife|girlfriend|age|birthday|height|biography|career\s+average|test\s+career|ipl\s+history|world\s+cup\s+history)\b/i,
  /\b(president|election|politics|stock\s+price|crypto|bitcoin|recipe|capital\s+of|quantum|python\s+code|javascript)\b/i,
  /\b(pitch\s+report|umpire\s+name|crowd\s+attendance|ticket\s+price|tv\s+channel|streaming\s+link)\b/i,
  /\b(next\s+ball|what\s+will\s+happen\s+next|will\s+he\s+hit)\b/i,
];

const SUPPORTED_HINTS =
  "Try asking about the score, run rate, overs, extras, wides, no-balls, wickets, fours, sixes, dot balls, last over, highest over, top batters, top bowlers, target, or leaderboard leader.";

export function isUnsupportedQuestion(question: string): boolean {
  const q = question.trim();
  if (!q) return true;
  return UNSUPPORTED_PATTERNS.some((pattern) => pattern.test(q));
}

export async function computeGroundedMatchStats(
  matchId: string
): Promise<GroundedMatchStats | null> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      innings: {
        orderBy: { inningsNumber: "asc" },
      },
    },
  });

  if (!match) return null;

  const currentInnings =
    match.innings.find((i) => i.inningsNumber === match.currentInnings) ??
    match.innings[match.innings.length - 1];

  const balls = currentInnings
    ? await prisma.ball.findMany({
        where: { matchId, inningsId: currentInnings.id },
        orderBy: { seq: "asc" },
      })
    : [];

  const batterMap = new Map<string, BatterStat>();
  const bowlerMap = new Map<string, BowlerStat>();
  const overMap = new Map<number, OverSummary>();
  const recentWickets: GroundedMatchStats["recentWickets"] = [];
  let dotBalls = 0;

  for (const ball of balls) {
    // Batter stats (wides do not count as balls faced by batter)
    const batter = batterMap.get(ball.batter) ?? {
      name: ball.batter,
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      out: false,
    };
    batter.runs += ball.runsOffBat;
    if (ball.extraType !== "WIDE") {
      batter.ballsFaced += 1;
    }
    if (ball.runsOffBat === 4) batter.fours += 1;
    if (ball.runsOffBat === 6) batter.sixes += 1;
    if (ball.isWicket && (!ball.dismissedBatter || ball.dismissedBatter === ball.batter)) {
      batter.out = true;
    }
    batter.strikeRate =
      batter.ballsFaced > 0 ? Number(((batter.runs / batter.ballsFaced) * 100).toFixed(1)) : 0;
    batterMap.set(ball.batter, batter);

    // Bowler stats
    const bowler = bowlerMap.get(ball.bowler) ?? {
      name: ball.bowler,
      legalBalls: 0,
      overs: "0.0",
      runsConceded: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
      economy: 0,
    };
    if (ball.legalBall) bowler.legalBalls += 1;
    // Byes & leg-byes are not charged to bowler
    if (ball.extraType === "BYE" || ball.extraType === "LEG_BYE") {
      bowler.runsConceded += ball.runsOffBat;
    } else {
      bowler.runsConceded += ball.totalRuns;
    }
    if (ball.extraType === "WIDE") bowler.wides += 1;
    if (ball.extraType === "NO_BALL") bowler.noBalls += 1;
    if (ball.isWicket && ball.wicketType?.toLowerCase() !== "run out") {
      bowler.wickets += 1;
    }
    bowler.overs = formatOvers(bowler.legalBalls);
    bowler.economy = calculateRunRate(bowler.runsConceded, bowler.legalBalls);
    bowlerMap.set(ball.bowler, bowler);

    // Over summary
    const overEntry = overMap.get(ball.over) ?? {
      over: ball.over,
      runs: 0,
      wickets: 0,
      extras: 0,
      legalBalls: 0,
    };
    overEntry.runs += ball.totalRuns;
    overEntry.extras += ball.extras;
    if (ball.isWicket) overEntry.wickets += 1;
    if (ball.legalBall) overEntry.legalBalls += 1;
    overMap.set(ball.over, overEntry);

    if (ball.legalBall && ball.totalRuns === 0 && !ball.isWicket) {
      dotBalls += 1;
    }

    if (ball.isWicket) {
      recentWickets.push({
        overLabel: `${ball.over - 1}.${ball.ballInOver}`,
        batter: ball.dismissedBatter || ball.batter,
        bowler: ball.bowler,
        type: ball.wicketType,
      });
    }
  }

  const overSummaries = Array.from(overMap.values()).sort((a, b) => a.over - b.over);
  const completedOvers = overSummaries.filter((o) => o.legalBalls >= 6);
  const lastOver =
    completedOvers.length > 0
      ? completedOvers[completedOvers.length - 1]
      : overSummaries[overSummaries.length - 1] ?? null;

  const highestOver =
    overSummaries.length > 0
      ? [...overSummaries].sort((a, b) => b.runs - a.runs || a.over - b.over)[0]
      : null;

  const topBatters = Array.from(batterMap.values())
    .sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced)
    .slice(0, 5);

  const topBowlers = Array.from(bowlerMap.values())
    .sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)
    .slice(0, 5);

  const topPred = await prisma.prediction.groupBy({
    by: ["userId"],
    where: { matchId, status: "SETTLED" },
    _sum: { points: true },
    orderBy: { _sum: { points: "desc" } },
    take: 1,
  });

  let leaderboardTop: { name: string; points: number } | null = null;
  if (topPred.length > 0 && (topPred[0]._sum.points ?? 0) >= 0) {
    const user = await prisma.user.findUnique({
      where: { id: topPred[0].userId },
      select: { name: true },
    });
    if (user) {
      leaderboardTop = { name: user.name, points: topPred[0]._sum.points ?? 0 };
    }
  }

  const runs = currentInnings?.runs ?? 0;
  const wickets = currentInnings?.wickets ?? 0;
  const legalBalls = currentInnings?.legalBalls ?? 0;
  const target = currentInnings?.target ?? null;

  return {
    matchId: match.id,
    title: match.title,
    venue: match.venue,
    status: match.status,
    statusText: match.statusText,
    format: match.format,
    totalOvers: match.totalOvers,
    currentInnings: currentInnings?.inningsNumber ?? match.currentInnings,
    displayInnings: currentInnings?.displayInnings ?? 1,
    cycle: match.cycle,
    battingTeam: currentInnings?.battingTeam ?? match.teamA,
    bowlingTeam: currentInnings?.bowlingTeam ?? match.teamB,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    target,
    requiredRunRate: calculateRequiredRunRate(target, runs, legalBalls, match.totalOvers),
    extras: currentInnings?.extras ?? 0,
    wides: currentInnings?.wides ?? 0,
    noBalls: currentInnings?.noBalls ?? 0,
    byes: currentInnings?.byes ?? 0,
    legByes: currentInnings?.legByes ?? 0,
    fours: currentInnings?.fours ?? 0,
    sixes: currentInnings?.sixes ?? 0,
    dotBalls,
    totalDeliveries: balls.length,
    lastOver,
    highestOver,
    overSummaries,
    topBatters,
    topBowlers,
    recentWickets: recentWickets.slice(-5).reverse(),
    allInnings: match.innings.slice(-4).map((inn) => ({
      inningsNumber: inn.inningsNumber,
      displayInnings: inn.displayInnings,
      cycle: inn.cycle,
      battingTeam: inn.battingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: formatOvers(inn.legalBalls),
      runRate: calculateRunRate(inn.runs, inn.legalBalls),
    })),
    leaderboardTop,
  };
}

export function buildDeterministicAnswer(question: string, stats: GroundedMatchStats): string {
  const q = question.toLowerCase();

  if (stats.totalDeliveries === 0) {
    if (/(score|run|wicket|over|stat|batter|bowler|extra|summary)/.test(q)) {
      return `No deliveries have been recorded yet for ${stats.title}. Current score is 0/0 after 0.0 overs.`;
    }
  }

  // Specific over lookup e.g. "over 2"
  const overMatch = q.match(/\bover\s*(\d+)\b/);
  if (overMatch) {
    const requestedOver = Number(overMatch[1]);
    const found = stats.overSummaries.find((o) => o.over === requestedOver);
    if (!found) {
      return `Over ${requestedOver} has no recorded deliveries yet in the current innings (${stats.battingTeam} ${stats.runs}/${stats.wickets} in ${stats.overs} overs).`;
    }
    return `In Over ${found.over}, ${stats.battingTeam} scored ${found.runs} run${found.runs === 1 ? "" : "s"} (${found.extras} extras, ${found.wickets} wicket${found.wickets === 1 ? "" : "s"}) across ${found.legalBalls} legal ball${found.legalBalls === 1 ? "" : "s"}.`;
  }

  if (/(leaderboard|leading\s+fan|top\s+predictor|prediction\s+leader|\bpoints?\b)/.test(q)) {
    if (!stats.leaderboardTop) {
      return `No predictions have been settled yet for ${stats.title}.`;
    }
    return `${stats.leaderboardTop.name} currently leads the prediction leaderboard with ${stats.leaderboardTop.points} points.`;
  }

  if (/(highest|best|biggest|most\s+expensive)\s+over\b/.test(q)) {
    if (!stats.highestOver) {
      return `No overs have been bowled yet in the current innings.`;
    }
    return `The highest-scoring over so far is Over ${stats.highestOver.over}, producing ${stats.highestOver.runs} runs (${stats.highestOver.extras} extras, ${stats.highestOver.wickets} wicket${stats.highestOver.wickets === 1 ? "" : "s"}).`;
  }

  if (/(last|previous|latest|recent)\s+over\b/.test(q)) {
    if (!stats.lastOver) {
      return `No deliveries have been recorded yet in the current innings.`;
    }
    return `In the most recent over (Over ${stats.lastOver.over}), ${stats.battingTeam} scored ${stats.lastOver.runs} runs with ${stats.lastOver.extras} extras and ${stats.lastOver.wickets} wicket${stats.lastOver.wickets === 1 ? "" : "s"} (${stats.lastOver.legalBalls} legal balls).`;
  }

  if (/\b(extras?|wides?|no[\s-]*balls?|byes?|leg[\s-]*byes?)\b/.test(q)) {
    return `Extras in the current innings total ${stats.extras}: ${stats.wides} wide runs, ${stats.noBalls} no-ball runs, ${stats.byes} byes, and ${stats.legByes} leg byes.`;
  }

  if (/\b(boundar(?:y|ies)|fours?|six(?:es)?|4s|6s)\b/.test(q)) {
    return `${stats.battingTeam} has hit ${stats.fours} four${stats.fours === 1 ? "" : "s"} and ${stats.sixes} six${stats.sixes === 1 ? "" : "es"} so far (${stats.fours * 4 + stats.sixes * 6} runs in boundaries).`;
  }

  if (/\b(dot\s+balls?|dots)\b/.test(q)) {
    return `There have been ${stats.dotBalls} dot balls out of ${stats.legalBalls} legal deliveries in the current innings.`;
  }

  if (/\b(batters?|batsm[ae]n|top\s+scorers?|most\s+runs|batting)\b/.test(q)) {
    if (stats.topBatters.length === 0) {
      return `No batter statistics are recorded yet for the current innings.`;
    }
    const list = stats.topBatters
      .slice(0, 3)
      .map((b) => `${b.name}: ${b.runs} (${b.ballsFaced} balls, ${b.fours}x4, ${b.sixes}x6, SR ${b.strikeRate})`)
      .join("; ");
    return `Top batters for ${stats.battingTeam} in this innings: ${list}.`;
  }

  if (/\b(bowlers?|bowling|most\s+wickets|wicket\s+takers?|economy)\b/.test(q)) {
    if (stats.topBowlers.length === 0) {
      return `No bowling statistics are recorded yet for the current innings.`;
    }
    const list = stats.topBowlers
      .slice(0, 3)
      .map((b) => `${b.name}: ${b.wickets}/${b.runsConceded} (${b.overs} ov, Econ ${b.economy})`)
      .join("; ");
    return `Top bowlers for ${stats.bowlingTeam} in this innings: ${list}.`;
  }

  if (/\b(wickets?|dismiss(?:al|als|ed)?|fall\s+of\s+wickets?|out)\b/.test(q)) {
    if (stats.wickets === 0) {
      return `No wickets have fallen yet in the current innings. ${stats.battingTeam} is ${stats.runs}/0 after ${stats.overs} overs.`;
    }
    const latest = stats.recentWickets[0];
    const latestText = latest
      ? ` Most recent dismissal: ${latest.batter} (${latest.type || "out"}) off ${latest.bowler} at ${latest.overLabel}.`
      : "";
    return `${stats.battingTeam} has lost ${stats.wickets} wicket${stats.wickets === 1 ? "" : "s"} in ${stats.overs} overs.${latestText}`;
  }

  if (/\b(target|need|chase|chasing|required|rrr)\b/.test(q)) {
    if (!stats.target) {
      return `This is the first innings, so no target has been set yet. ${stats.battingTeam} is ${stats.runs}/${stats.wickets} in ${stats.overs} overs (RR ${stats.runRate}).`;
    }
    const needed = Math.max(0, stats.target - stats.runs);
    const ballsLeft = Math.max(0, stats.totalOvers * 6 - stats.legalBalls);
    return `${stats.battingTeam} needs ${needed} more run${needed === 1 ? "" : "s"} from ${ballsLeft} legal balls to reach the target of ${stats.target} (RRR ${stats.requiredRunRate ?? "N/A"}).`;
  }

  if (/\b(run\s*rate|rr|crr|overs?|scores?|summary|status|match\s+update|how\s+is\s+the\s+match|innings)\b/.test(q)) {
    const targetBit = stats.target
      ? ` Chasing ${stats.target} (RRR ${stats.requiredRunRate ?? "N/A"}).`
      : "";
    return `${stats.battingTeam} is ${stats.runs}/${stats.wickets} after ${stats.overs} overs (RR ${stats.runRate}) with ${stats.extras} extras (${stats.wides}W, ${stats.noBalls}NB), ${stats.fours} fours and ${stats.sixes} sixes.${targetBit}`;
  }

  // If the question doesn't match any supported match-data intent, refuse instead of guessing
  return `I can only answer questions grounded in recorded match data for ${stats.title}. ${SUPPORTED_HINTS}`;
}

export async function askMatch(
  matchId: string,
  question: string
): Promise<{
  answer: string;
  grounded: boolean;
  refused: boolean;
  provider: "gemini" | "deterministic";
}> {
  const stats = await computeGroundedMatchStats(matchId);
  if (!stats) {
    return {
      answer: `Match "${matchId}" was not found.`,
      grounded: true,
      refused: true,
      provider: "deterministic",
    };
  }

  if (isUnsupportedQuestion(question)) {
    return {
      answer: `I can't answer that because it is outside the recorded match statistics for ${stats.title}. I only answer questions strictly from persisted match data and never invent numbers. ${SUPPORTED_HINTS}`,
      grounded: true,
      refused: true,
      provider: "deterministic",
    };
  }

  // Strict grounded check: if the question isn't clearly about cricket match stats, let deterministic answer refuse safely
  const deterministicAnswer = buildDeterministicAnswer(question, stats);
  const deterministicRefused = deterministicAnswer.startsWith(
    "I can only answer questions grounded in recorded match data"
  );

  if (deterministicRefused) {
    return {
      answer: deterministicAnswer,
      grounded: true,
      refused: true,
      provider: "deterministic",
    };
  }

  const prompt = [
    "You are Krikbuzz Live's strictly grounded match statistics assistant.",
    "RULES:",
    "1. Answer ONLY using exact facts and numbers from the JSON below.",
    "2. NEVER invent, estimate, or extrapolate any number not present in the JSON.",
    "3. If the JSON does not contain what is asked, refuse politely.",
    "4. Keep the answer concise (1-3 sentences).",
    `Match stats JSON: ${JSON.stringify(stats)}`,
    `User question: ${JSON.stringify(question)}`,
  ].join("\n");

  const geminiText = await generateWithGemini(prompt, {
    timeoutMs: 5000,
    maxOutputTokens: 160,
    temperature: 0.1,
  });

  if (geminiText) {
    return {
      answer: geminiText.trim(),
      grounded: true,
      refused: false,
      provider: "gemini",
    };
  }

  return {
    answer: deterministicAnswer,
    grounded: true,
    refused: false,
    provider: "deterministic",
  };
}
