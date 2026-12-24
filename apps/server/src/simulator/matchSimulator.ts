import { ExtraType, MatchStatus } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import {
  calculateRequiredRunRate,
  calculateRunRate,
  formatOvers,
  getOverFromLegalBalls,
  isLegalExtraType,
} from "../lib/scoring.js";
import { wsHub, type BallEventPayload } from "../ws/hub.js";
import { scheduleBallCommentary } from "../ai/commentary.js";
import { broadcastLeaderboard, settleOverPredictionsTx } from "../services/predictionService.js";

const TEAM_A = {
  name: "Mumbai Mavericks",
  short: "MUM",
  batters: [
    "R. Sharma",
    "I. Kishan",
    "S. Yadav",
    "T. Varma",
    "H. Pandya",
    "N. Dhir",
    "T. David",
    "K. Pandya",
    "J. Bumrah",
    "T. Boult",
    "P. Chawla",
  ],
  bowlers: ["J. Bumrah", "T. Boult", "H. Pandya", "P. Chawla", "K. Pandya"],
};

const TEAM_B = {
  name: "Bengaluru Blazers",
  short: "BLR",
  batters: [
    "V. Kohli",
    "F. du Plessis",
    "R. Patidar",
    "G. Maxwell",
    "C. Green",
    "D. Karthik",
    "M. Lomror",
    "M. Siraj",
    "Y. Dayal",
    "L. Ferguson",
    "K. Sharma",
  ],
  bowlers: ["M. Siraj", "L. Ferguson", "Y. Dayal", "G. Maxwell", "K. Sharma"],
};

const WICKET_TYPES = ["bowled", "caught", "lbw", "caught behind", "run out", "stumped"];

export interface GeneratedDelivery {
  runsOffBat: number;
  extras: number;
  extraType: ExtraType;
  totalRuns: number;
  legalBall: boolean;
  isWicket: boolean;
  wicketType: string | null;
}

export function generateRealisticDelivery(rand: () => number = Math.random): GeneratedDelivery {
  const roll = rand();

  // ~7% Wides (illegal delivery)
  if (roll < 0.07) {
    const extraRuns = rand() < 0.15 ? 2 : 1;
    return {
      runsOffBat: 0,
      extras: extraRuns,
      extraType: ExtraType.WIDE,
      totalRuns: extraRuns,
      legalBall: false,
      isWicket: false,
      wicketType: null,
    };
  }

  // ~3% No-balls (illegal delivery)
  if (roll < 0.1) {
    const batRuns = rand() < 0.25 ? 4 : rand() < 0.5 ? 1 : 0;
    return {
      runsOffBat: batRuns,
      extras: 1,
      extraType: ExtraType.NO_BALL,
      totalRuns: 1 + batRuns,
      legalBall: false,
      isWicket: false,
      wicketType: null,
    };
  }

  // ~3% Byes / Leg-byes (legal delivery)
  if (roll < 0.13) {
    const isBye = rand() < 0.4;
    const byeRuns = rand() < 0.75 ? 1 : 4;
    return {
      runsOffBat: 0,
      extras: byeRuns,
      extraType: isBye ? ExtraType.BYE : ExtraType.LEG_BYE,
      totalRuns: byeRuns,
      legalBall: true,
      isWicket: false,
      wicketType: null,
    };
  }

  // ~5.5% Wickets (legal delivery)
  if (roll < 0.185) {
    const wicketType = WICKET_TYPES[Math.floor(rand() * WICKET_TYPES.length)];
    return {
      runsOffBat: 0,
      extras: 0,
      extraType: ExtraType.NONE,
      totalRuns: 0,
      legalBall: true,
      isWicket: true,
      wicketType,
    };
  }

  // Legal scoring balls
  const runRoll = rand();
  let runsOffBat = 0;
  if (runRoll < 0.30) runsOffBat = 0;
  else if (runRoll < 0.64) runsOffBat = 1;
  else if (runRoll < 0.78) runsOffBat = 2;
  else if (runRoll < 0.81) runsOffBat = 3;
  else if (runRoll < 0.93) runsOffBat = 4;
  else runsOffBat = 6;

  return {
    runsOffBat,
    extras: 0,
    extraType: ExtraType.NONE,
    totalRuns: runsOffBat,
    legalBall: true,
    isWicket: false,
    wicketType: null,
  };
}

function buildDeliverySummary(
  delivery: GeneratedDelivery,
  batter: string,
  bowler: string
): string {
  if (delivery.isWicket) {
    return `WICKET! ${batter} ${delivery.wicketType ?? "out"} b ${bowler}`;
  }
  if (delivery.extraType === ExtraType.WIDE) {
    return delivery.totalRuns > 1 ? `Wide + ${delivery.totalRuns - 1}` : "Wide ball";
  }
  if (delivery.extraType === ExtraType.NO_BALL) {
    return delivery.runsOffBat > 0
      ? `No ball + ${delivery.runsOffBat} off the bat`
      : "No ball";
  }
  if (delivery.extraType === ExtraType.BYE) {
    return `${delivery.extras} bye${delivery.extras > 1 ? "s" : ""}`;
  }
  if (delivery.extraType === ExtraType.LEG_BYE) {
    return `${delivery.extras} leg bye${delivery.extras > 1 ? "s" : ""}`;
  }
  if (delivery.runsOffBat === 6) return `SIX! ${batter} clears the ropes`;
  if (delivery.runsOffBat === 4) return `FOUR! ${batter} finds the boundary`;
  if (delivery.runsOffBat === 0) return "Dot ball";
  if (delivery.runsOffBat === 1) return "1 run";
  return `${delivery.runsOffBat} runs`;
}

export class MatchSimulator {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private running = false;

  async ensureDemoMatch(matchId: string = env.DEMO_MATCH_ID): Promise<void> {
    const existing = await prisma.match.findUnique({ where: { id: matchId } });
    if (!existing) {
      await prisma.match.create({
        data: {
          id: matchId,
          title: `${TEAM_A.name} vs ${TEAM_B.name}`,
          teamA: TEAM_A.name,
          teamB: TEAM_B.name,
          teamAShort: TEAM_A.short,
          teamBShort: TEAM_B.short,
          venue: "Wankhede Stadium, Mumbai",
          format: "T20",
          totalOvers: env.DEMO_TOTAL_OVERS,
          status: MatchStatus.LIVE,
          cycle: 1,
          currentInnings: 1,
          currentOver: 1,
          lastSeq: 0,
          statusText: `${TEAM_A.name} elected to bat`,
        },
      });
    }

    // Keep lastSeq synchronized with MAX(seq) in Ball table across restarts
    const maxBall = await prisma.ball.aggregate({
      where: { matchId },
      _max: { seq: true },
    });
    const maxSeq = maxBall._max.seq ?? 0;

    const match = await prisma.match.findUniqueOrThrow({
      where: { id: matchId },
      include: { innings: { orderBy: { inningsNumber: "asc" } } },
    });

    if (match.innings.length === 0) {
      await prisma.innings.create({
        data: {
          matchId,
          inningsNumber: 1,
          displayInnings: 1,
          cycle: 1,
          battingTeam: match.teamA,
          bowlingTeam: match.teamB,
          status: MatchStatus.LIVE,
        },
      });
    }

    if (match.lastSeq !== maxSeq) {
      await prisma.match.update({
        where: { id: matchId },
        data: { lastSeq: maxSeq },
      });
    }
  }

  async start(matchId: string = env.DEMO_MATCH_ID, intervalMs: number = env.SIMULATOR_INTERVAL_MS): Promise<void> {
    await this.ensureDemoMatch(matchId);
    this.running = true;
    this.stopTimer(matchId);

    const tick = async () => {
      if (!this.running) return;
      try {
        const match = await prisma.match.findUnique({
          where: { id: matchId },
          select: { simulatorPaused: true },
        });
        if (match && !match.simulatorPaused) {
          await this.generateNextBall(matchId);
        }
      } catch (error) {
        console.error(`Simulator tick error for match "${matchId}":`, error);
      }
    };

    // Emit one ball promptly shortly after boot, then on fixed interval (<3s guaranteed by default)
    const timer = setInterval(() => {
      void tick();
    }, intervalMs);
    timer.unref?.();
    this.timers.set(matchId, timer);

    console.log(`Match simulator started for "${matchId}" (every ${intervalMs}ms)`);
  }

  stop(): void {
    this.running = false;
    for (const [, timer] of this.timers) {
      clearInterval(timer);
    }
    this.timers.clear();
  }

  private stopTimer(matchId: string): void {
    const existing = this.timers.get(matchId);
    if (existing) {
      clearInterval(existing);
      this.timers.delete(matchId);
    }
  }

  // Serializes delivery writes per match so seq stays strictly increasing with zero race conditions
  async generateNextBall(
    matchId: string,
    forcedDelivery?: Partial<GeneratedDelivery>
  ): Promise<BallEventPayload> {
    const prev = this.queues.get(matchId) ?? Promise.resolve();
    const task = prev
      .catch(() => undefined)
      .then(() => this.persistAndBroadcastBall(matchId, forcedDelivery));
    this.queues.set(matchId, task);
    return task;
  }

  async setPaused(matchId: string, paused: boolean) {
    return prisma.match.update({
      where: { id: matchId },
      data: { simulatorPaused: paused },
      select: { id: true, simulatorPaused: true },
    });
  }

  async startNewMatchCycle(matchId: string) {
    const prev = this.queues.get(matchId) ?? Promise.resolve();
    const task = prev
      .catch(() => undefined)
      .then(async () => {
        return prisma.$transaction(async (tx) => {
          const match = await tx.match.findUniqueOrThrow({ where: { id: matchId } });
          const nextCycle = match.cycle + 1;
          const nextInningsNumber = match.currentInnings + 1;
          const batFirst = nextCycle % 2 === 1 ? match.teamA : match.teamB;
          const bowlFirst = nextCycle % 2 === 1 ? match.teamB : match.teamA;

          await tx.innings.updateMany({
            where: { matchId, status: MatchStatus.LIVE },
            data: { status: MatchStatus.COMPLETED },
          });

          await tx.innings.create({
            data: {
              matchId,
              inningsNumber: nextInningsNumber,
              displayInnings: 1,
              cycle: nextCycle,
              battingTeam: batFirst,
              bowlingTeam: bowlFirst,
              status: MatchStatus.LIVE,
            },
          });

          return tx.match.update({
            where: { id: matchId },
            data: {
              cycle: nextCycle,
              currentInnings: nextInningsNumber,
              currentOver: 1,
              status: MatchStatus.LIVE,
              winner: null,
              statusText: `New match (Cycle ${nextCycle}): ${batFirst} batting first`,
            },
          });
        });
      });
    this.queues.set(matchId, task);
    return task;
  }

  private async persistAndBroadcastBall(
    matchId: string,
    forcedDelivery?: Partial<GeneratedDelivery>
  ): Promise<BallEventPayload> {
    const txResult = await prisma.$transaction(async (tx) => {
      let match = await tx.match.findUnique({ where: { id: matchId } });
      if (!match) {
        throw new Error(`Match "${matchId}" does not exist`);
      }

      // If previous match cycle completed, start a fresh cycle automatically while keeping seq increasing forever
      if (match.status === MatchStatus.COMPLETED) {
        const nextCycle = match.cycle + 1;
        const nextInningsNum = match.currentInnings + 1;
        const batFirst = nextCycle % 2 === 1 ? match.teamA : match.teamB;
        const bowlFirst = nextCycle % 2 === 1 ? match.teamB : match.teamA;

        await tx.innings.create({
          data: {
            matchId,
            inningsNumber: nextInningsNum,
            displayInnings: 1,
            cycle: nextCycle,
            battingTeam: batFirst,
            bowlingTeam: bowlFirst,
            status: MatchStatus.LIVE,
          },
        });

        match = await tx.match.update({
          where: { id: matchId },
          data: {
            cycle: nextCycle,
            currentInnings: nextInningsNum,
            currentOver: 1,
            status: MatchStatus.LIVE,
            winner: null,
            statusText: `Match Cycle ${nextCycle}: ${batFirst} elected to bat`,
          },
        });
      }

      let activeInnings = await tx.innings.findUnique({
        where: {
          matchId_inningsNumber: {
            matchId,
            inningsNumber: match.currentInnings,
          },
        },
      });

      if (!activeInnings) {
        activeInnings = await tx.innings.create({
          data: {
            matchId,
            inningsNumber: match.currentInnings,
            displayInnings: 1,
            cycle: match.cycle,
            battingTeam: match.teamA,
            bowlingTeam: match.teamB,
            status: MatchStatus.LIVE,
          },
        });
      }

      // Always derive seq from persisted MAX(seq) to guarantee monotonic ordering across restarts & loops
      const maxBall = await tx.ball.aggregate({
        where: { matchId },
        _max: { seq: true },
      });
      const nextSeq = (maxBall._max.seq ?? 0) + 1;

      const { over, ballInOver } = getOverFromLegalBalls(activeInnings.legalBalls);

      const baseDelivery = generateRealisticDelivery();
      const extraType = forcedDelivery?.extraType ?? baseDelivery.extraType;
      const runsOffBat = forcedDelivery?.runsOffBat ?? baseDelivery.runsOffBat;
      const extras =
        forcedDelivery?.extras !== undefined
          ? forcedDelivery.extras
          : forcedDelivery?.extraType
          ? extraType === ExtraType.NONE
            ? 0
            : 1
          : baseDelivery.extras;
      const legalBall =
        forcedDelivery?.legalBall !== undefined
          ? forcedDelivery.legalBall
          : isLegalExtraType(extraType);
      const isWicket =
        forcedDelivery?.isWicket !== undefined
          ? forcedDelivery.isWicket
          : forcedDelivery?.extraType
          ? false
          : baseDelivery.isWicket;
      const wicketType = isWicket
        ? forcedDelivery?.wicketType ?? baseDelivery.wicketType ?? "bowled"
        : null;
      const totalRuns =
        forcedDelivery?.totalRuns !== undefined
          ? forcedDelivery.totalRuns
          : runsOffBat + extras;

      const delivery: GeneratedDelivery = {
        runsOffBat,
        extras,
        extraType,
        totalRuns,
        legalBall,
        isWicket,
        wicketType,
      };

      const battingRoster = activeInnings.battingTeam === TEAM_A.name ? TEAM_A : TEAM_B;
      const bowlingRoster = activeInnings.bowlingTeam === TEAM_A.name ? TEAM_A : TEAM_B;

      const strikerIdx = Math.min(activeInnings.wickets, battingRoster.batters.length - 1);
      const nonStrikerIdx = Math.min(activeInnings.wickets + 1, battingRoster.batters.length - 1);
      const batter =
        activeInnings.legalBalls % 2 === 0
          ? battingRoster.batters[strikerIdx]
          : battingRoster.batters[nonStrikerIdx];
      const bowler = bowlingRoster.bowlers[(over - 1) % bowlingRoster.bowlers.length];
      const summary = buildDeliverySummary(delivery, batter, bowler);

      // Check whether this is the very first delivery of the over (locks predictions)
      const ballsAlreadyInOver = await tx.ball.count({
        where: { matchId, innings: activeInnings.inningsNumber, over },
      });
      const isFirstBallOfOver = ballsAlreadyInOver === 0;

      const ball = await tx.ball.create({
        data: {
          matchId,
          inningsId: activeInnings.id,
          innings: activeInnings.inningsNumber,
          over,
          ballInOver,
          seq: nextSeq,
          legalBall: delivery.legalBall,
          runsOffBat: delivery.runsOffBat,
          extras: delivery.extras,
          extraType: delivery.extraType,
          totalRuns: delivery.totalRuns,
          isWicket: delivery.isWicket,
          wicketType: delivery.wicketType,
          batter,
          bowler,
          dismissedBatter: delivery.isWicket ? batter : null,
          isFour: delivery.runsOffBat === 4,
          isSix: delivery.runsOffBat === 6,
          summary,
        },
      });

      const newRuns = activeInnings.runs + delivery.totalRuns;
      const newWickets = activeInnings.wickets + (delivery.isWicket ? 1 : 0);
      const newLegalBalls = activeInnings.legalBalls + (delivery.legalBall ? 1 : 0);
      const newExtras = activeInnings.extras + delivery.extras;
      const newWides =
        activeInnings.wides + (delivery.extraType === ExtraType.WIDE ? delivery.extras : 0);
      const newNoBalls =
        activeInnings.noBalls + (delivery.extraType === ExtraType.NO_BALL ? delivery.extras : 0);
      const newByes =
        activeInnings.byes + (delivery.extraType === ExtraType.BYE ? delivery.extras : 0);
      const newLegByes =
        activeInnings.legByes + (delivery.extraType === ExtraType.LEG_BYE ? delivery.extras : 0);
      const newFours = activeInnings.fours + (delivery.runsOffBat === 4 ? 1 : 0);
      const newSixes = activeInnings.sixes + (delivery.runsOffBat === 6 ? 1 : 0);

      const overCompleted = delivery.legalBall && newLegalBalls % 6 === 0;
      const allOut = newWickets >= 10;
      const oversExhausted = newLegalBalls >= match.totalOvers * 6;
      const targetReached =
        activeInnings.target !== null && newRuns >= activeInnings.target;
      const inningsEnded = allOut || oversExhausted || targetReached;

      const updatedInnings = await tx.innings.update({
        where: { id: activeInnings.id },
        data: {
          runs: newRuns,
          wickets: newWickets,
          legalBalls: newLegalBalls,
          extras: newExtras,
          wides: newWides,
          noBalls: newNoBalls,
          byes: newByes,
          legByes: newLegByes,
          fours: newFours,
          sixes: newSixes,
          status: inningsEnded ? MatchStatus.COMPLETED : MatchStatus.LIVE,
        },
      });

      // Settle predictions when the over completes OR innings ends early
      let settlement: { settledCount: number; actualRuns: number; actualBucket: string } | null =
        null;
      if (overCompleted || inningsEnded) {
        settlement = await settleOverPredictionsTx(
          tx,
          matchId,
          activeInnings.inningsNumber,
          over
        );
      }

      let nextCurrentInnings = match.currentInnings;
      let nextCurrentOver = Math.floor(newLegalBalls / 6) + 1;
      let nextStatus: MatchStatus = MatchStatus.LIVE;
      let nextWinner: string | null = match.winner;
      let nextStatusText =
        activeInnings.displayInnings === 1
          ? `${activeInnings.battingTeam} ${newRuns}/${newWickets} (${formatOvers(newLegalBalls)})`
          : `${activeInnings.battingTeam} need ${Math.max(
              0,
              (activeInnings.target ?? 0) - newRuns
            )} from ${Math.max(0, match.totalOvers * 6 - newLegalBalls)} balls`;

      if (inningsEnded) {
        if (activeInnings.displayInnings === 1) {
          // Transition to 2nd innings
          const secondInningsNum = activeInnings.inningsNumber + 1;
          const target = newRuns + 1;
          await tx.innings.create({
            data: {
              matchId,
              inningsNumber: secondInningsNum,
              displayInnings: 2,
              cycle: match.cycle,
              battingTeam: activeInnings.bowlingTeam,
              bowlingTeam: activeInnings.battingTeam,
              target,
              status: MatchStatus.LIVE,
            },
          });
          nextCurrentInnings = secondInningsNum;
          nextCurrentOver = 1;
          nextStatusText = `Innings break: ${activeInnings.bowlingTeam} need ${target} runs to win`;
        } else {
          // Match completed — next tick starts a new cycle while keeping seq increasing forever
          nextStatus = MatchStatus.COMPLETED;
          if (targetReached) {
            const wicketsLeft = Math.max(1, 10 - newWickets);
            nextWinner = activeInnings.battingTeam;
            nextStatusText = `${activeInnings.battingTeam} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? "" : "s"}!`;
          } else if (activeInnings.target && newRuns === activeInnings.target - 1) {
            nextWinner = "Tie";
            nextStatusText = "Match tied! Next match cycle starts shortly.";
          } else {
            const runMargin = Math.max(1, (activeInnings.target ?? 1) - 1 - newRuns);
            nextWinner = activeInnings.bowlingTeam;
            nextStatusText = `${activeInnings.bowlingTeam} won by ${runMargin} run${runMargin === 1 ? "" : "s"}!`;
          }
        }
      }

      await tx.match.update({
        where: { id: matchId },
        data: {
          currentInnings: nextCurrentInnings,
          currentOver: Math.min(nextCurrentOver, match.totalOvers),
          lastSeq: nextSeq,
          status: nextStatus,
          winner: nextWinner,
          statusText: nextStatusText,
        },
      });

      const ballEvent: BallEventPayload = {
        type: "ball",
        seq: ball.seq,
        matchId: ball.matchId,
        ballId: ball.id,
        innings: ball.innings,
        displayInnings: activeInnings.displayInnings,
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
        commentary: null,
        commentaryProvider: null,
        createdAt: ball.createdAt.toISOString(),
        scoreboard: {
          runs: updatedInnings.runs,
          wickets: updatedInnings.wickets,
          legalBalls: updatedInnings.legalBalls,
          overs: formatOvers(updatedInnings.legalBalls),
          runRate: calculateRunRate(updatedInnings.runs, updatedInnings.legalBalls),
          target: updatedInnings.target,
          requiredRunRate: calculateRequiredRunRate(
            updatedInnings.target,
            updatedInnings.runs,
            updatedInnings.legalBalls,
            match.totalOvers
          ),
          battingTeam: updatedInnings.battingTeam,
          bowlingTeam: updatedInnings.bowlingTeam,
          currentInnings: updatedInnings.inningsNumber,
          displayInnings: updatedInnings.displayInnings,
          currentOver: nextCurrentOver,
          statusText: nextStatusText,
          status: nextStatus,
          cycle: match.cycle,
          extras: updatedInnings.extras,
          wides: updatedInnings.wides,
          noBalls: updatedInnings.noBalls,
          fours: updatedInnings.fours,
          sixes: updatedInnings.sixes,
        },
      };

      return {
        ballEvent,
        isFirstBallOfOver,
        settlement,
        battingTeam: updatedInnings.battingTeam,
        bowlingTeam: updatedInnings.bowlingTeam,
        scoreLabel: `${updatedInnings.runs}/${updatedInnings.wickets} (${formatOvers(
          updatedInnings.legalBalls
        )})`,
        overLabel: `${over - 1}.${ballInOver}`,
      };
    });

    // 1. Broadcast ball IMMEDIATELY (well within 1s!)
    wsHub.broadcast(matchId, txResult.ballEvent);

    // 2. Notify clients if this ball locked the over's prediction window
    if (txResult.isFirstBallOfOver) {
      wsHub.broadcast(matchId, {
        type: "prediction_locked",
        matchId,
        innings: txResult.ballEvent.innings,
        over: txResult.ballEvent.over,
      });
    }

    // 3. Broadcast settlement & live leaderboard update when over ends
    if (txResult.settlement) {
      wsHub.broadcast(matchId, {
        type: "prediction_settled",
        matchId,
        innings: txResult.ballEvent.innings,
        over: txResult.ballEvent.over,
        actualRuns: txResult.settlement.actualRuns,
        actualBucket: txResult.settlement.actualBucket,
      });
      await broadcastLeaderboard(matchId);
    }

    // 4. Generate grounded AI commentary asynchronously (never delays the live feed)
    scheduleBallCommentary({
      matchId,
      ballId: txResult.ballEvent.ballId,
      seq: txResult.ballEvent.seq,
      overLabel: txResult.overLabel,
      battingTeam: txResult.battingTeam,
      bowlingTeam: txResult.bowlingTeam,
      batter: txResult.ballEvent.batter,
      bowler: txResult.ballEvent.bowler,
      runsOffBat: txResult.ballEvent.runsOffBat,
      extras: txResult.ballEvent.extras,
      extraType: txResult.ballEvent.extraType,
      totalRuns: txResult.ballEvent.totalRuns,
      isWicket: txResult.ballEvent.isWicket,
      wicketType: txResult.ballEvent.wicketType,
      scoreLabel: txResult.scoreLabel,
    });

    return txResult.ballEvent;
  }
}

export const matchSimulator = new MatchSimulator();
