export type PredictionBucket = "0-5" | "6-10" | "11+";

export const PREDICTION_BUCKETS: readonly PredictionBucket[] = ["0-5", "6-10", "11+"] as const;

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const ballsInCurrentOver = safeBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  const overs = legalBalls / 6;
  return Number((runs / overs).toFixed(2));
}

export function calculateRequiredRunRate(
  target: number | null | undefined,
  currentRuns: number,
  legalBalls: number,
  totalOvers: number
): number | null {
  if (!target || target <= 0) return null;
  const runsNeeded = target - currentRuns;
  if (runsNeeded <= 0) return 0;
  const remainingBalls = Math.max(0, totalOvers * 6 - legalBalls);
  if (remainingBalls === 0) return null;
  return Number(((runsNeeded / remainingBalls) * 6).toFixed(2));
}

export function getOverFromLegalBalls(legalBallsBeforeDelivery: number): {
  over: number;
  ballInOver: number;
} {
  const safeBalls = Math.max(0, legalBallsBeforeDelivery);
  return {
    over: Math.floor(safeBalls / 6) + 1, // 1-indexed over number
    ballInOver: (safeBalls % 6) + 1, // 1..6 within over
  };
}

export function isLegalExtraType(extraType: string): boolean {
  return extraType !== "WIDE" && extraType !== "NO_BALL";
}

export function runsToBucket(runs: number): PredictionBucket {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function scorePrediction(
  predicted: PredictionBucket,
  actualRuns: number
): { actualBucket: PredictionBucket; points: number; outcome: "exact" | "adjacent" | "miss" } {
  const actualBucket = runsToBucket(actualRuns);
  const predictedIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  const diff = Math.abs(predictedIdx - actualIdx);

  if (diff === 0) {
    return { actualBucket, points: 10, outcome: "exact" };
  }
  if (diff === 1) {
    return { actualBucket, points: 3, outcome: "adjacent" };
  }
  return { actualBucket, points: 0, outcome: "miss" };
}

export interface BallLikeForScoring {
  legalBall: boolean;
  runsOffBat: number;
  extras: number;
  extraType: "NONE" | "WIDE" | "NO_BALL" | "BYE" | "LEG_BYE";
  totalRuns: number;
  isWicket: boolean;
  over: number;
}

export function aggregateInningsScore(balls: BallLikeForScoring[]) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let wides = 0;
  let noBalls = 0;
  let byes = 0;
  let legByes = 0;
  let fours = 0;
  let sixes = 0;

  for (const ball of balls) {
    runs += ball.totalRuns;
    extras += ball.extras;
    if (ball.legalBall) legalBalls += 1;
    if (ball.isWicket) wickets += 1;
    if (ball.extraType === "WIDE") wides += ball.extras;
    if (ball.extraType === "NO_BALL") noBalls += ball.extras;
    if (ball.extraType === "BYE") byes += ball.extras;
    if (ball.extraType === "LEG_BYE") legByes += ball.extras;
    if (ball.runsOffBat === 4) fours += 1;
    if (ball.runsOffBat === 6) sixes += 1;
  }

  return {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    extras,
    wides,
    noBalls,
    byes,
    legByes,
    fours,
    sixes,
  };
}
