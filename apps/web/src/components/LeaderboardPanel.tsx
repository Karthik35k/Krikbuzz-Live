import { Trophy } from "lucide-react";
import type { LeaderboardEntry, User } from "../types";

interface LeaderboardPanelProps {
  leaderboard: LeaderboardEntry[];
  currentUser: User | null;
}

export function LeaderboardPanel({ leaderboard, currentUser }: LeaderboardPanelProps) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-amber-300" aria-hidden="true" />
          <h3 className="text-sm font-bold text-white">Live Fan Leaderboard</h3>
        </div>
        <span className="text-[11px] text-slate-400">Updates after each over</span>
      </div>

      {leaderboard.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-navy-700 py-10 text-center">
          <Trophy className="h-7 w-7 text-slate-600" aria-hidden="true" />
          <p className="mt-2 text-xs font-medium text-slate-300">No scores yet</p>
          <p className="mt-1 max-w-[220px] text-[11px] text-slate-500">
            Submit an over prediction to claim the #1 spot on the board.
          </p>
        </div>
      ) : (
        <ul className="space-y-2" aria-label="Prediction leaderboard">
          {leaderboard.map((entry) => {
            const isMe = currentUser?.id === entry.userId;
            const rankStyle =
              entry.rank === 1
                ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                : entry.rank === 2
                ? "bg-slate-400/20 text-slate-200 border-slate-400/40"
                : entry.rank === 3
                ? "bg-orange-500/20 text-orange-300 border-orange-500/40"
                : "bg-navy-800 text-slate-400 border-navy-600";

            return (
              <li
                key={entry.userId}
                className={`flex items-center justify-between rounded-xl border px-3 py-2.5 transition ${
                  isMe
                    ? "border-emerald-500/50 bg-emerald-500/10"
                    : "border-navy-700/70 bg-navy-900/60"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-bold ${rankStyle}`}
                  >
                    {entry.rank}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-white">
                      {entry.name}
                      {isMe && (
                        <span className="ml-1.5 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                          You
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {entry.exactHits} exact · {entry.adjacentHits} adj ·{" "}
                      {entry.settledPredictions}/{entry.totalPredictions} settled
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <span className="font-mono text-base font-extrabold text-emerald-300 tabular-nums">
                    {entry.points}
                  </span>
                  <span className="block text-[10px] uppercase tracking-wider text-slate-500">
                    pts
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
