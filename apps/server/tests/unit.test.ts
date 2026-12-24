import { describe, expect, it } from "vitest";
import {
  aggregateInningsScore,
  calculateRequiredRunRate,
  calculateRunRate,
  formatOvers,
  getOverFromLegalBalls,
  isLegalExtraType,
  runsToBucket,
  scorePrediction,
} from "../src/lib/scoring.js";
import { SlidingWindowRateLimiter } from "../src/lib/rateLimiter.js";
import { deterministicModerate } from "../src/ai/moderation.js";
import {
  buildDeterministicAnswer,
  isUnsupportedQuestion,
  type GroundedMatchStats,
} from "../src/ai/askMatch.js";
import { generateRealisticDelivery } from "../src/simulator/matchSimulator.js";

describe("Cricket scoring utilities", () => {
  it("formats overs using legal balls only", () => {
    expect(formatOvers(0)).toBe("0.0");
    expect(formatOvers(1)).toBe("0.1");
    expect(formatOvers(5)).toBe("0.5");
    expect(formatOvers(6)).toBe("1.0");
    expect(formatOvers(14)).toBe("2.2");
    expect(formatOvers(120)).toBe("20.0");
  });

  it("calculates run rate and required run rate safely", () => {
    expect(calculateRunRate(10, 0)).toBe(0);
    expect(calculateRunRate(12, 6)).toBe(12);
    expect(calculateRunRate(15, 9)).toBe(10);
    expect(calculateRequiredRunRate(null, 20, 12, 20)).toBeNull();
    expect(calculateRequiredRunRate(101, 41, 60, 20)).toBe(6);
    expect(calculateRequiredRunRate(50, 55, 60, 20)).toBe(0);
  });

  it("identifies legal vs illegal extra types correctly", () => {
    expect(isLegalExtraType("NONE")).toBe(true);
    expect(isLegalExtraType("BYE")).toBe(true);
    expect(isLegalExtraType("LEG_BYE")).toBe(true);
    expect(isLegalExtraType("WIDE")).toBe(false);
    expect(isLegalExtraType("NO_BALL")).toBe(false);
  });

  it("computes over and ball-in-over indices from legal balls", () => {
    expect(getOverFromLegalBalls(0)).toEqual({ over: 1, ballInOver: 1 });
    expect(getOverFromLegalBalls(5)).toEqual({ over: 1, ballInOver: 6 });
    expect(getOverFromLegalBalls(6)).toEqual({ over: 2, ballInOver: 1 });
  });

  it("aggregates runs, wickets, extras, and run rate excluding illegal deliveries from overs", () => {
    const score = aggregateInningsScore([
      { legalBall: true, runsOffBat: 4, extras: 0, extraType: "NONE", totalRuns: 4, isWicket: false, over: 1 },
      { legalBall: false, runsOffBat: 0, extras: 1, extraType: "WIDE", totalRuns: 1, isWicket: false, over: 1 },
      { legalBall: false, runsOffBat: 1, extras: 1, extraType: "NO_BALL", totalRuns: 2, isWicket: false, over: 1 },
      { legalBall: true, runsOffBat: 0, extras: 0, extraType: "NONE", totalRuns: 0, isWicket: true, over: 1 },
      { legalBall: true, runsOffBat: 6, extras: 0, extraType: "NONE", totalRuns: 6, isWicket: false, over: 1 },
    ]);

    expect(score.runs).toBe(13);
    expect(score.wickets).toBe(1);
    expect(score.legalBalls).toBe(3);
    expect(score.overs).toBe("0.3");
    expect(score.runRate).toBe(26);
    expect(score.extras).toBe(2);
    expect(score.wides).toBe(1);
    expect(score.noBalls).toBe(1);
    expect(score.fours).toBe(1);
    expect(score.sixes).toBe(1);
  });

  it("generates realistic deliveries including wides, no-balls, wickets, and scoring shots", () => {
    expect(generateRealisticDelivery(() => 0.01).extraType).toBe("WIDE");
    expect(generateRealisticDelivery(() => 0.01).legalBall).toBe(false);
    expect(generateRealisticDelivery(() => 0.08).extraType).toBe("NO_BALL");
    expect(generateRealisticDelivery(() => 0.08).legalBall).toBe(false);
    expect(generateRealisticDelivery(() => 0.15).isWicket).toBe(true);
    expect(generateRealisticDelivery(() => 0.15).legalBall).toBe(true);
  });
});

describe("Prediction bucket scoring", () => {
  it("maps run totals into the exact required buckets", () => {
    expect(runsToBucket(0)).toBe("0-5");
    expect(runsToBucket(5)).toBe("0-5");
    expect(runsToBucket(6)).toBe("6-10");
    expect(runsToBucket(10)).toBe("6-10");
    expect(runsToBucket(11)).toBe("11+");
    expect(runsToBucket(24)).toBe("11+");
  });

  it("awards 10 for exact, 3 for adjacent, and 0 for opposite bucket", () => {
    expect(scorePrediction("0-5", 4)).toEqual({ actualBucket: "0-5", points: 10, outcome: "exact" });
    expect(scorePrediction("6-10", 8)).toEqual({ actualBucket: "6-10", points: 10, outcome: "exact" });
    expect(scorePrediction("11+", 14)).toEqual({ actualBucket: "11+", points: 10, outcome: "exact" });

    expect(scorePrediction("0-5", 7)).toEqual({ actualBucket: "6-10", points: 3, outcome: "adjacent" });
    expect(scorePrediction("6-10", 3)).toEqual({ actualBucket: "0-5", points: 3, outcome: "adjacent" });
    expect(scorePrediction("6-10", 12)).toEqual({ actualBucket: "11+", points: 3, outcome: "adjacent" });
    expect(scorePrediction("11+", 9)).toEqual({ actualBucket: "6-10", points: 3, outcome: "adjacent" });

    expect(scorePrediction("0-5", 15)).toEqual({ actualBucket: "11+", points: 0, outcome: "miss" });
    expect(scorePrediction("11+", 2)).toEqual({ actualBucket: "0-5", points: 0, outcome: "miss" });
  });
});

describe("Chat rate limiter & moderation", () => {
  it("allows up to 5 messages in 10 seconds and blocks the 6th", () => {
    const limiter = new SlidingWindowRateLimiter(5, 10_000);
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) {
      expect(limiter.check("user-1", t0 + i * 500).allowed).toBe(true);
    }
    const sixth = limiter.check("user-1", t0 + 3000);
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSeconds).toBeGreaterThan(0);

    // Other user has separate quota
    expect(limiter.check("user-2", t0 + 3000).allowed).toBe(true);

    // After 10s window passes, user-1 is allowed again
    expect(limiter.check("user-1", t0 + 10_500).allowed).toBe(true);
  });

  it("allows friendly banter and blocks abusive/harmful messages", () => {
    expect(deterministicModerate("What a cracking six! Come on Mumbai!").allowed).toBe(true);
    expect(deterministicModerate("Poor line from the bowler, big over!").allowed).toBe(true);
    expect(deterministicModerate("You fucking idiot umpire").allowed).toBe(false);
    expect(deterministicModerate("f.u.c.k this player").allowed).toBe(false);
    expect(deterministicModerate("kill yourself loser").allowed).toBe(false);
    expect(deterministicModerate("DM for odds and guaranteed betting tip").allowed).toBe(false);
  });
});

describe("Grounded AI Ask the Match", () => {
  const sampleStats: GroundedMatchStats = {
    matchId: "demo",
    title: "Mumbai Mavericks vs Bengaluru Blazers",
    venue: "Wankhede Stadium",
    status: "LIVE",
    statusText: "Live",
    format: "T20",
    totalOvers: 20,
    currentInnings: 1,
    displayInnings: 1,
    cycle: 1,
    battingTeam: "Mumbai Mavericks",
    bowlingTeam: "Bengaluru Blazers",
    runs: 23,
    wickets: 1,
    legalBalls: 12,
    overs: "2.0",
    runRate: 11.5,
    target: null,
    requiredRunRate: null,
    extras: 3,
    wides: 2,
    noBalls: 1,
    byes: 0,
    legByes: 0,
    fours: 2,
    sixes: 1,
    dotBalls: 3,
    totalDeliveries: 15,
    lastOver: { over: 2, runs: 13, wickets: 1, extras: 1, legalBalls: 6 },
    highestOver: { over: 2, runs: 13, wickets: 1, extras: 1, legalBalls: 6 },
    overSummaries: [
      { over: 1, runs: 10, wickets: 0, extras: 2, legalBalls: 6 },
      { over: 2, runs: 13, wickets: 1, extras: 1, legalBalls: 6 },
    ],
    topBatters: [{ name: "R. Sharma", runs: 14, ballsFaced: 7, fours: 2, sixes: 1, strikeRate: 200, out: false }],
    topBowlers: [{ name: "M. Siraj", legalBalls: 6, overs: "1.0", runsConceded: 10, wickets: 0, wides: 2, noBalls: 0, economy: 10 }],
    recentWickets: [{ overLabel: "1.4", batter: "I. Kishan", bowler: "L. Ferguson", type: "caught" }],
    allInnings: [],
    leaderboardTop: { name: "Arjun Fan", points: 10 },
  };

  it("refuses unsupported questions", () => {
    expect(isUnsupportedQuestion("What is the weather forecast?")).toBe(true);
    expect(isUnsupportedQuestion("Who will win the match?")).toBe(true);
    expect(isUnsupportedQuestion("What are the betting odds?")).toBe(true);
    expect(isUnsupportedQuestion("What is the current run rate?")).toBe(false);
  });

  it("computes grounded answers from stored stats without inventing numbers", () => {
    const scoreAns = buildDeterministicAnswer("What is the score and run rate?", sampleStats);
    expect(scoreAns).toContain("23/1");
    expect(scoreAns).toContain("2.0");
    expect(scoreAns).toContain("11.5");

    const extrasAns = buildDeterministicAnswer("How many wides and no-balls?", sampleStats);
    expect(extrasAns).toContain("3");
    expect(extrasAns).toContain("2 wide");
    expect(extrasAns).toContain("1 no-ball");

    const refusal = buildDeterministicAnswer("Tell me a joke about space cats", sampleStats);
    expect(refusal).toContain("only answer questions grounded in recorded match data");
  });
});
