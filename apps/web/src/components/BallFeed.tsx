import { useMemo, useState } from "react";
import { Activity, Sparkles } from "lucide-react";
import { formatBallBadge } from "../lib/ballStream";
import type { BallEvent } from "../types";

type FeedFilter = "all" | "boundaries" | "wickets" | "extras";

interface BallFeedProps {
  balls: BallEvent[];
  loading: boolean;
  replayedCount: number;
}

export function BallFeed({ balls, loading, replayedCount }: BallFeedProps) {
  const [filter, setFilter] = useState<FeedFilter>("all");

  const filteredBalls = useMemo(() => {
    const desc = [...balls].reverse();
    switch (filter) {
      case "boundaries":
        return desc.filter((b) => b.isFour || b.isSix || b.runsOffBat >= 4);
      case "wickets":
        return desc.filter((b) => b.isWicket);
      case "extras":
        return desc.filter((b) => b.extraType !== "NONE");
      default:
        return desc;
    }
  }, [balls, filter]);

  const filters: Array<{ key: FeedFilter; label: string }> = [
    { key: "all", label: "All" },
    { key: "boundaries", label: "4s & 6s" },
    { key: "wickets", label: "Wickets" },
    { key: "extras", label: "Extras" },
  ];

  return (
    <section
      aria-label="Ball-by-ball commentary feed"
      className="glass-panel flex flex-col rounded-2xl p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-700/60 pb-3">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-white">
            Ball-by-Ball Feed
          </h2>
          <span className="rounded-full bg-navy-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
            {balls.length}
          </span>
          {replayedCount > 0 && (
            <span className="hidden rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300 sm:inline">
              Replayed {replayedCount}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-navy-900/90 p-1" role="tablist">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                filter === f.key
                  ? "bg-emerald-500 text-navy-950 font-semibold"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 max-h-[560px] space-y-2.5 overflow-y-auto pr-1">
        {loading && balls.length === 0 ? (
          <div className="space-y-2.5 py-4" aria-label="Loading deliveries">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-16 animate-pulse rounded-xl border border-navy-700/50 bg-navy-800/50"
              />
            ))}
          </div>
        ) : filteredBalls.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-navy-700 py-12 text-center">
            <Activity className="h-8 w-8 text-slate-600" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-slate-300">
              {balls.length === 0
                ? "Waiting for the next delivery..."
                : "No deliveries match this filter yet."}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {balls.length === 0
                ? "The match simulator broadcasts live balls every 2.5 seconds."
                : "Try switching back to All deliveries."}
            </p>
          </div>
        ) : (
          filteredBalls.slice(0, 80).map((ball) => {
            const badge = formatBallBadge(ball);
            const overLabel = `${ball.over - 1}.${ball.ballInOver}`;
            return (
              <article
                key={ball.seq}
                className="animate-ball-in flex gap-3 rounded-xl border border-navy-700/60 bg-navy-900/65 p-3 transition hover:border-navy-600"
              >
                <div className="flex shrink-0 flex-col items-center gap-1">
                  <span
                    className={`flex h-9 min-w-[36px] items-center justify-center rounded-xl border px-2 font-mono text-sm font-bold ${badge.tone}`}
                  >
                    {badge.label}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {overLabel}
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-white">
                      {ball.bowler}{" "}
                      <span className="font-normal text-slate-400">to</span> {ball.batter}
                    </p>
                    <div className="flex items-center gap-1.5">
                      {!ball.legalBall && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
                          Extra
                        </span>
                      )}
                      <span className="rounded bg-navy-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                        seq #{ball.seq}
                      </span>
                    </div>
                  </div>
                  <p className="mt-0.5 text-sm font-medium text-slate-200">{ball.summary}</p>
                  {ball.commentary ? (
                    <p className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-navy-800/70 px-2.5 py-1.5 text-xs leading-relaxed text-emerald-100/90">
                      <Sparkles
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400"
                        aria-hidden="true"
                      />
                      <span>{ball.commentary}</span>
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] italic text-slate-500">
                      Generating commentary...
                    </p>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
