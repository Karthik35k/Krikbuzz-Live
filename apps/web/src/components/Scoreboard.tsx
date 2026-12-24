import { FastForward, Pause, Play, RefreshCw, Zap } from "lucide-react";
import { formatBallBadge } from "../lib/ballStream";
import type { BallEvent, MatchSummary, Scoreboard, User } from "../types";

interface ScoreboardProps {
  match: MatchSummary | null;
  scoreboard: Scoreboard | null;
  balls: BallEvent[];
  user: User | null;
  simBusy: boolean;
  onAdminSimulate: (payload: {
    action?: "step" | "pause" | "resume" | "burst" | "reset_match";
    extraType?: string;
    runsOffBat?: number;
    isWicket?: boolean;
  }) => void;
}

export function ScoreboardCard({
  match,
  scoreboard,
  balls,
  user,
  simBusy,
  onAdminSimulate,
}: ScoreboardProps) {
  const board = scoreboard ?? match?.scoreboard;
  const activeInnings = board?.currentInnings ?? match?.currentInnings ?? 1;
  const activeOver = board?.currentOver ?? match?.currentOver ?? 1;

  // Deliveries in the latest active over (or previous if current over just started)
  const inningsBalls = balls.filter((b) => b.innings === activeInnings);
  const currentOverBalls = inningsBalls.filter((b) => b.over === activeOver);
  const displayOverBalls =
    currentOverBalls.length > 0
      ? currentOverBalls
      : activeOver > 1
      ? inningsBalls.filter((b) => b.over === activeOver - 1)
      : [];
  const displayOverNumber =
    currentOverBalls.length > 0 ? activeOver : Math.max(1, activeOver - 1);

  const isChasing = Boolean(board?.target);
  const runsNeeded = isChasing && board?.target ? Math.max(0, board.target - board.runs) : 0;
  const ballsLeft =
    match && board ? Math.max(0, match.totalOvers * 6 - board.legalBalls) : 0;

  return (
    <section
      aria-label="Live scoreboard"
      className="hero-gradient relative overflow-hidden rounded-2xl border border-navy-700/80 p-5 shadow-2xl sm:p-6"
    >
      {/* Top row: venue, format, status pill */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 font-semibold uppercase tracking-wider text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-live-dot" />
            {board?.status ?? match?.status ?? "LIVE"}
          </span>
          <span className="rounded-md bg-navy-800/80 px-2 py-0.5 font-mono text-[11px] text-slate-300">
            {match?.format ?? "T20"} · {match?.totalOvers ?? 20} ov
          </span>
          {board && (
            <span className="rounded-md bg-navy-800/80 px-2 py-0.5 text-[11px] text-slate-300">
              Innings {board.displayInnings} {board.cycle > 1 ? `· Cycle ${board.cycle}` : ""}
            </span>
          )}
        </div>
        <span className="text-xs text-slate-400">{match?.venue ?? "Wankhede Stadium, Mumbai"}</span>
      </div>

      {/* Main score display */}
      <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-slate-300">
            {match?.title ?? "Loading match..."}
          </p>
          <div className="mt-1 flex flex-wrap items-baseline gap-3" aria-live="polite">
            <h1 className="text-4xl font-extrabold tracking-tight text-white tabular-nums sm:text-5xl">
              {board ? `${board.runs}/${board.wickets}` : "0/0"}
            </h1>
            <span className="font-mono text-xl font-semibold text-emerald-300 tabular-nums sm:text-2xl">
              ({board?.overs ?? "0.0"})
            </span>
          </div>
          <p className="mt-1.5 text-sm font-medium text-emerald-200/90">
            {board?.battingTeam ?? match?.teamA ?? "—"} batting · vs{" "}
            {board?.bowlingTeam ?? match?.teamB ?? "—"}
          </p>
        </div>

        {/* Rate cards */}
        <div className="grid grid-cols-3 gap-2 sm:flex sm:gap-3">
          <div className="rounded-xl border border-navy-700/80 bg-navy-900/70 px-3 py-2 text-center sm:min-w-[84px]">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              CRR
            </p>
            <p className="mt-0.5 font-mono text-lg font-bold text-white tabular-nums">
              {board ? board.runRate.toFixed(2) : "0.00"}
            </p>
          </div>
          <div className="rounded-xl border border-navy-700/80 bg-navy-900/70 px-3 py-2 text-center sm:min-w-[84px]">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {isChasing ? "Target" : "Extras"}
            </p>
            <p className="mt-0.5 font-mono text-lg font-bold text-amber-300 tabular-nums">
              {isChasing ? board?.target : board?.extras ?? 0}
            </p>
          </div>
          <div className="rounded-xl border border-navy-700/80 bg-navy-900/70 px-3 py-2 text-center sm:min-w-[84px]">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {isChasing ? "RRR" : "4s / 6s"}
            </p>
            <p className="mt-0.5 font-mono text-lg font-bold text-sky-300 tabular-nums">
              {isChasing
                ? board?.requiredRunRate !== null && board?.requiredRunRate !== undefined
                  ? board.requiredRunRate.toFixed(2)
                  : "—"
                : `${board?.fours ?? 0}/${board?.sixes ?? 0}`}
            </p>
          </div>
        </div>
      </div>

      {/* Status + extras line */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-navy-700/60 pt-3 text-xs">
        <p className="font-medium text-slate-200">
          {isChasing && board?.status === "LIVE"
            ? `${board.battingTeam} need ${runsNeeded} run${runsNeeded === 1 ? "" : "s"} from ${ballsLeft} legal balls`
            : board?.statusText ?? match?.statusText ?? "Waiting for first delivery"}
        </p>
        {board && (
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400">
            <span>Wides: {board.wides}</span>
            <span>·</span>
            <span>No-balls: {board.noBalls}</span>
            <span>·</span>
            <span>4s: {board.fours}</span>
            <span>·</span>
            <span>6s: {board.sixes}</span>
          </div>
        )}
      </div>

      {/* This over pills */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {displayOverBalls.length > 0 ? `Over ${displayOverNumber}:` : "Over 1:"}
        </span>
        {displayOverBalls.length === 0 ? (
          <span className="text-xs text-slate-500">Awaiting first delivery...</span>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {displayOverBalls.map((ball) => {
              const badge = formatBallBadge(ball);
              return (
                <span
                  key={ball.seq}
                  title={`#${ball.seq}: ${ball.summary}`}
                  className={`inline-flex h-7 min-w-[28px] items-center justify-center rounded-full border px-2 font-mono text-xs font-bold ${badge.tone}`}
                >
                  {badge.label}
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* Admin simulator controls */}
      {user?.role === "ADMIN" && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5">
          <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            Admin Sim
          </span>
          <button
            type="button"
            disabled={simBusy}
            onClick={() => onAdminSimulate({ action: "step" })}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-navy-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
            Next Ball
          </button>
          <button
            type="button"
            disabled={simBusy}
            onClick={() => onAdminSimulate({ action: "step", extraType: "WIDE", runsOffBat: 0 })}
            className="rounded-lg border border-amber-500/40 bg-navy-900 px-2.5 py-1 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
          >
            + Wide
          </button>
          <button
            type="button"
            disabled={simBusy}
            onClick={() => onAdminSimulate({ action: "step", extraType: "NO_BALL", runsOffBat: 1 })}
            className="rounded-lg border border-amber-500/40 bg-navy-900 px-2.5 py-1 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
          >
            + No-Ball
          </button>
          <button
            type="button"
            disabled={simBusy}
            onClick={() => onAdminSimulate({ action: "step", isWicket: true, runsOffBat: 0 })}
            className="rounded-lg border border-rose-500/40 bg-navy-900 px-2.5 py-1 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
          >
            + Wicket
          </button>
          <button
            type="button"
            disabled={simBusy}
            onClick={() =>
              onAdminSimulate({ action: match?.simulatorPaused ? "resume" : "pause" })
            }
            className="inline-flex items-center gap-1 rounded-lg border border-navy-600 bg-navy-900 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-navy-800 disabled:opacity-50"
          >
            {match?.simulatorPaused ? (
              <>
                <Play className="h-3 w-3" aria-hidden="true" /> Resume
              </>
            ) : (
              <>
                <Pause className="h-3 w-3" aria-hidden="true" /> Pause
              </>
            )}
          </button>
          <button
            type="button"
            disabled={simBusy}
            onClick={() => onAdminSimulate({ action: "reset_match" })}
            className="inline-flex items-center gap-1 rounded-lg border border-navy-600 bg-navy-900 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-navy-800 disabled:opacity-50"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" /> New Cycle
          </button>
        </div>
      )}
    </section>
  );
}
