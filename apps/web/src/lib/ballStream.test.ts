import { describe, expect, it } from "vitest";
import { applyCommentaryUpdate, createBallState, mergeBalls } from "./ballStream";
import type { BallEvent } from "../types";

function makeBall(seq: number, commentary: string | null = null): BallEvent {
  return {
    type: "ball",
    seq,
    matchId: "demo",
    ballId: `ball-${seq}`,
    innings: 1,
    displayInnings: 1,
    over: 1,
    ballInOver: Math.min(6, seq),
    legalBall: true,
    runsOffBat: 1,
    extras: 0,
    extraType: "NONE",
    totalRuns: 1,
    isWicket: false,
    wicketType: null,
    batter: "R. Sharma",
    bowler: "M. Siraj",
    dismissedBatter: null,
    isFour: false,
    isSix: false,
    summary: "1 run",
    commentary,
    createdAt: new Date().toISOString(),
  };
}

describe("Client ball stream buffering & deduplication", () => {
  it("deduplicates overlapping replayed and live events and keeps strict seq order", () => {
    let state = createBallState();
    state = mergeBalls(state, [makeBall(3), makeBall(1)]);
    state = mergeBalls(state, [makeBall(2), makeBall(3), makeBall(4)]);

    expect(state.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4]);
    expect(state.lastSeq).toBe(4);
  });

  it("updates commentary asynchronously without duplicating ball entries", () => {
    let state = createBallState();
    state = mergeBalls(state, [makeBall(1, null), makeBall(2, null)]);
    state = applyCommentaryUpdate(state, 1, "Crisp single into the off side!", "deterministic");

    expect(state.balls).toHaveLength(2);
    expect(state.balls[0].commentary).toBe("Crisp single into the off side!");
    expect(state.balls[1].commentary).toBeNull();
  });
});
