import type { BallEvent } from "../types";

export interface BallDeduperState {
  balls: BallEvent[];
  seenSeqs: Set<number>;
  lastSeq: number;
}

export function createBallState(): BallDeduperState {
  return {
    balls: [],
    seenSeqs: new Set<number>(),
    lastSeq: 0,
  };
}

// Inserts balls in strictly ascending seq order while ignoring duplicates
export function mergeBalls(state: BallDeduperState, incoming: BallEvent[]): BallDeduperState {
  if (incoming.length === 0) return state;

  let changed = false;
  const nextSeen = new Set(state.seenSeqs);
  const bySeq = new Map<number, BallEvent>();
  for (const existing of state.balls) {
    bySeq.set(existing.seq, existing);
  }

  let nextLastSeq = state.lastSeq;
  for (const ball of incoming) {
    if (nextSeen.has(ball.seq)) {
      // Allow commentary update if previously absent
      const existing = bySeq.get(ball.seq);
      if (existing && !existing.commentary && ball.commentary) {
        bySeq.set(ball.seq, {
          ...existing,
          commentary: ball.commentary,
          commentaryProvider: ball.commentaryProvider,
        });
        changed = true;
      }
      continue;
    }
    nextSeen.add(ball.seq);
    bySeq.set(ball.seq, ball);
    if (ball.seq > nextLastSeq) nextLastSeq = ball.seq;
    changed = true;
  }

  if (!changed) return state;

  const sorted = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
  return {
    balls: sorted,
    seenSeqs: nextSeen,
    lastSeq: nextLastSeq,
  };
}

export function applyCommentaryUpdate(
  state: BallDeduperState,
  seq: number,
  text: string,
  provider: string
): BallDeduperState {
  const idx = state.balls.findIndex((b) => b.seq === seq);
  if (idx === -1) return state;
  const existing = state.balls[idx];
  if (existing.commentary === text && existing.commentaryProvider === provider) {
    return state;
  }
  const nextBalls = state.balls.slice();
  nextBalls[idx] = { ...existing, commentary: text, commentaryProvider: provider };
  return {
    ...state,
    balls: nextBalls,
  };
}

export function formatBallBadge(ball: BallEvent): { label: string; tone: string } {
  if (ball.isWicket) {
    return {
      label: "W",
      tone: "bg-rose-500/20 text-rose-300 border-rose-500/50",
    };
  }
  if (ball.extraType === "WIDE") {
    return {
      label: ball.totalRuns > 1 ? `${ball.totalRuns}Wd` : "Wd",
      tone: "bg-amber-500/20 text-amber-300 border-amber-500/50",
    };
  }
  if (ball.extraType === "NO_BALL") {
    return {
      label: ball.runsOffBat > 0 ? `${ball.totalRuns}Nb` : "Nb",
      tone: "bg-amber-500/20 text-amber-300 border-amber-500/50",
    };
  }
  if (ball.extraType === "BYE" || ball.extraType === "LEG_BYE") {
    return {
      label: `${ball.extras}${ball.extraType === "BYE" ? "B" : "Lb"}`,
      tone: "bg-slate-700/60 text-slate-200 border-slate-500/50",
    };
  }
  if (ball.runsOffBat === 6) {
    return {
      label: "6",
      tone: "bg-emerald-500/25 text-emerald-200 border-emerald-400/70 shadow-glow",
    };
  }
  if (ball.runsOffBat === 4) {
    return {
      label: "4",
      tone: "bg-sky-500/20 text-sky-200 border-sky-400/60",
    };
  }
  if (ball.runsOffBat === 0) {
    return {
      label: "•",
      tone: "bg-navy-800 text-slate-400 border-navy-600",
    };
  }
  return {
    label: String(ball.runsOffBat),
    tone: "bg-navy-800 text-slate-100 border-navy-600",
  };
}
