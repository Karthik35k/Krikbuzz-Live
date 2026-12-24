import { prisma } from "../lib/prisma.js";
import { HttpError } from "../lib/errors.js";
import {
  calculateRequiredRunRate,
  calculateRunRate,
  formatOvers,
} from "../lib/scoring.js";
import type { BallEventPayload } from "../ws/hub.js";

export function formatBallRecord(
  ball: {
    id: string;
    matchId: string;
    innings: number;
    over: number;
    ballInOver: number;
    seq: number;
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
    createdAt: Date;
    commentary?: { text: string; provider: string } | null;
    inningsRef?: { displayInnings: number } | null;
  }
): BallEventPayload {
  return {
    type: "ball",
    seq: ball.seq,
    matchId: ball.matchId,
    ballId: ball.id,
    innings: ball.innings,
    displayInnings: ball.inningsRef?.displayInnings ?? ((ball.innings - 1) % 2) + 1,
    over: ball.over,
    ballInOver: ball.ballInOver,
    legalBall: ball.legalBall,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRuns: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    batter: ball.batter,
    bowler: ball.bowler,
    dismissedBatter: ball.dismissedBatter,
    isFour: ball.isFour,
    isSix: ball.isSix,
    summary: ball.summary,
    commentary: ball.commentary?.text ?? null,
    commentaryProvider: ball.commentary?.provider ?? null,
    createdAt: ball.createdAt.toISOString(),
  };
}

export async function listMatches() {
  const matches = await prisma.match.findMany({
    orderBy: [{ status: "asc" }, { createdAt: "asc" }],
    include: {
      innings: {
        orderBy: { inningsNumber: "asc" },
      },
    },
  });

  return matches.map((match) => formatMatchSummary(match));
}

export async function getMatchById(matchId: string) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      innings: {
        orderBy: { inningsNumber: "asc" },
      },
    },
  });

  if (!match) {
    throw new HttpError(404, `Match "${matchId}" not found`, "MATCH_NOT_FOUND");
  }

  return formatMatchSummary(match);
}

function formatMatchSummary(match: {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  teamAShort: string;
  teamBShort: string;
  venue: string;
  format: string;
  totalOvers: number;
  status: string;
  cycle: number;
  currentInnings: number;
  currentOver: number;
  lastSeq: number;
  winner: string | null;
  statusText: string;
  simulatorPaused: boolean;
  createdAt: Date;
  updatedAt: Date;
  innings: Array<{
    id: string;
    inningsNumber: number;
    displayInnings: number;
    cycle: number;
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    legalBalls: number;
    extras: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
    fours: number;
    sixes: number;
    target: number | null;
    status: string;
  }>;
}) {
  const cycleInnings = match.innings.filter((i) => i.cycle === match.cycle);
  const activeInnings =
    match.innings.find((i) => i.inningsNumber === match.currentInnings) ??
    cycleInnings[cycleInnings.length - 1] ??
    match.innings[match.innings.length - 1];

  const runs = activeInnings?.runs ?? 0;
  const wickets = activeInnings?.wickets ?? 0;
  const legalBalls = activeInnings?.legalBalls ?? 0;
  const target = activeInnings?.target ?? null;

  return {
    id: match.id,
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    teamAShort: match.teamAShort,
    teamBShort: match.teamBShort,
    venue: match.venue,
    format: match.format,
    totalOvers: match.totalOvers,
    status: match.status,
    cycle: match.cycle,
    currentInnings: match.currentInnings,
    displayInnings: activeInnings?.displayInnings ?? 1,
    currentOver: match.currentOver,
    lastSeq: match.lastSeq,
    winner: match.winner,
    statusText: match.statusText,
    simulatorPaused: match.simulatorPaused,
    scoreboard: activeInnings
      ? {
          runs,
          wickets,
          legalBalls,
          overs: formatOvers(legalBalls),
          runRate: calculateRunRate(runs, legalBalls),
          target,
          requiredRunRate: calculateRequiredRunRate(target, runs, legalBalls, match.totalOvers),
          battingTeam: activeInnings.battingTeam,
          bowlingTeam: activeInnings.bowlingTeam,
          currentInnings: activeInnings.inningsNumber,
          displayInnings: activeInnings.displayInnings,
          currentOver: match.currentOver,
          statusText: match.statusText,
          status: match.status,
          cycle: match.cycle,
          extras: activeInnings.extras,
          wides: activeInnings.wides,
          noBalls: activeInnings.noBalls,
          byes: activeInnings.byes,
          legByes: activeInnings.legByes,
          fours: activeInnings.fours,
          sixes: activeInnings.sixes,
        }
      : null,
    innings: cycleInnings.map((inn) => ({
      id: inn.id,
      inningsNumber: inn.inningsNumber,
      displayInnings: inn.displayInnings,
      cycle: inn.cycle,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      legalBalls: inn.legalBalls,
      overs: formatOvers(inn.legalBalls),
      runRate: calculateRunRate(inn.runs, inn.legalBalls),
      extras: inn.extras,
      wides: inn.wides,
      noBalls: inn.noBalls,
      byes: inn.byes,
      legByes: inn.legByes,
      fours: inn.fours,
      sixes: inn.sixes,
      target: inn.target,
      status: inn.status,
    })),
    createdAt: match.createdAt.toISOString(),
    updatedAt: match.updatedAt.toISOString(),
  };
}

export async function getBallsSince(matchId: string, since: number): Promise<BallEventPayload[]> {
  const safeSince = Number.isFinite(since) && since > 0 ? Math.floor(since) : 0;
  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: safeSince },
    },
    orderBy: { seq: "asc" },
    include: {
      commentary: { select: { text: true, provider: true } },
      inningsRef: { select: { displayInnings: true } },
    },
  });

  return balls.map(formatBallRecord);
}

export async function loadReplayBalls(matchId: string, since: number) {
  const [maxAgg, balls] = await Promise.all([
    prisma.ball.aggregate({
      where: { matchId },
      _max: { seq: true },
    }),
    getBallsSince(matchId, since),
  ]);

  return {
    latestSeq: maxAgg._max.seq ?? 0,
    balls,
  };
}
