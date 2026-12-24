import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Lock, Target } from "lucide-react";
import { api, ApiError } from "../lib/api";
import type { PredictionBucket, PredictionRecord, Scoreboard, User } from "../types";

interface PredictionsPanelProps {
  matchId: string;
  totalOvers: number;
  scoreboard: Scoreboard | null;
  lockedOvers: Set<string>;
  lastSettlement: { innings: number; over: number; actualRuns: number; actualBucket: string } | null;
  user: User | null;
  token: string | null;
  onRequireAuth: () => void;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; desc: string }> = [
  { value: "0-5", label: "0–5", desc: "Tight over" },
  { value: "6-10", label: "6–10", desc: "Steady flow" },
  { value: "11+", label: "11+", desc: "Big over" },
];

export function PredictionsPanel({
  matchId,
  totalOvers,
  scoreboard,
  lockedOvers,
  lastSettlement,
  user,
  token,
  onRequireAuth,
}: PredictionsPanelProps) {
  const currentInnings = scoreboard?.currentInnings ?? 1;
  const currentOver = scoreboard?.currentOver ?? 1;
  const defaultNextOver = Math.min(totalOvers, currentOver + 1);

  const [selectedOver, setSelectedOver] = useState<number>(defaultNextOver);
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>("6-10");
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    const key = `${currentInnings}:${selectedOver}`;
    if (lockedOvers.has(key) && defaultNextOver <= totalOvers && selectedOver < defaultNextOver) {
      setSelectedOver(defaultNextOver);
    }
  }, [currentInnings, defaultNextOver, lockedOvers, selectedOver, totalOvers]);

  const loadPredictions = useCallback(async () => {
    if (!token) {
      setPredictions([]);
      return;
    }
    try {
      const res = await api.getPredictions(matchId, token);
      setPredictions(res.predictions);
    } catch {
      // silent refresh error
    }
  }, [matchId, token]);

  useEffect(() => {
    void loadPredictions();
  }, [loadPredictions, lastSettlement]);

  const isSelectedLocked = lockedOvers.has(`${currentInnings}:${selectedOver}`);
  const existingForSelected = predictions.find(
    (p) => p.innings === currentInnings && p.over === selectedOver
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      await api.submitPrediction(
        matchId,
        { innings: currentInnings, over: selectedOver, bucket: selectedBucket },
        token
      );
      setFeedback({
        type: "ok",
        text: `Locked in ${selectedBucket} runs for Over ${selectedOver}!`,
      });
      await loadPredictions();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Could not submit prediction. Please try again.";
      setFeedback({ type: "error", text: msg });
    } finally {
      setSubmitting(false);
    }
  };

  const overOptions: number[] = [];
  for (let ov = Math.max(1, currentOver); ov <= Math.min(totalOvers, currentOver + 5); ov++) {
    overOptions.push(ov);
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-navy-700/70 bg-navy-900/60 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <h3 className="text-sm font-bold text-white">Predict Over Runs</h3>
          </div>
          <span className="text-[11px] font-medium text-emerald-300">
            10 pts exact · 3 pts adj
          </span>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          One pick per over. Locks when the first delivery starts (extras included).
        </p>

        <form onSubmit={handleSubmit} className="mt-3 space-y-3">
          <div>
            <label htmlFor="pred-over-select" className="mb-1 block text-xs font-medium text-slate-300">
              Innings {scoreboard?.displayInnings ?? 1} · Choose Over
            </label>
            <select
              id="pred-over-select"
              value={selectedOver}
              onChange={(e) => setSelectedOver(Number(e.target.value))}
              className="w-full rounded-lg border border-navy-600 bg-navy-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            >
              {overOptions.map((ov) => {
                const locked = lockedOvers.has(`${currentInnings}:${ov}`);
                return (
                  <option key={ov} value={ov}>
                    Over {ov} {locked ? "(Locked)" : "(Open)"}
                  </option>
                );
              })}
            </select>
          </div>

          <fieldset>
            <legend className="mb-1.5 text-xs font-medium text-slate-300">
              Runs in Over {selectedOver} (including extras)
            </legend>
            <div className="grid grid-cols-3 gap-2">
              {BUCKETS.map((b) => {
                const active = selectedBucket === b.value;
                return (
                  <button
                    key={b.value}
                    type="button"
                    onClick={() => setSelectedBucket(b.value)}
                    aria-pressed={active}
                    className={`rounded-xl border px-2 py-2.5 text-center transition ${
                      active
                        ? "border-emerald-400 bg-emerald-500/20 text-emerald-200 shadow-glow"
                        : "border-navy-600 bg-navy-950/70 text-slate-300 hover:border-navy-500"
                    }`}
                  >
                    <span className="block font-mono text-sm font-bold">{b.label}</span>
                    <span className="mt-0.5 block text-[10px] opacity-80">{b.desc}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {isSelectedLocked ? (
            <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Over {selectedOver} is locked — choose the next upcoming over.
            </div>
          ) : existingForSelected ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              You picked <strong className="font-mono">{existingForSelected.bucket}</strong> for Over{" "}
              {selectedOver}.
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting || (Boolean(user) && (isSelectedLocked || Boolean(existingForSelected)))}
            className="w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-navy-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {!user
              ? "Sign in to Predict"
              : submitting
              ? "Submitting..."
              : `Submit Pick (${selectedBucket})`}
          </button>

          {feedback && (
            <p
              role="alert"
              className={`rounded-lg px-3 py-2 text-xs font-medium ${
                feedback.type === "ok"
                  ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                  : "border border-rose-500/30 bg-rose-500/10 text-rose-200"
              }`}
            >
              {feedback.text}
            </p>
          )}
        </form>
      </div>

      {/* User history */}
      <div>
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-400">
          Your Predictions
        </h4>
        {!user ? (
          <p className="rounded-xl border border-dashed border-navy-700 p-4 text-center text-xs text-slate-400">
            Log in to track your over picks and climb the leaderboard.
          </p>
        ) : predictions.length === 0 ? (
          <p className="rounded-xl border border-dashed border-navy-700 p-4 text-center text-xs text-slate-400">
            No predictions yet for this match. Pick an upcoming over above!
          </p>
        ) : (
          <ul className="max-h-56 space-y-2 overflow-y-auto pr-1">
            {predictions.map((pred) => (
              <li
                key={pred.id}
                className="flex items-center justify-between rounded-xl border border-navy-700/60 bg-navy-900/60 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-white">Over {pred.over}</span>
                  <span className="ml-2 font-mono text-emerald-300">{pred.bucket}</span>
                  {pred.status === "SETTLED" && (
                    <span className="ml-2 text-slate-400">
                      (Actual: {pred.actualRuns} → {pred.actualBucket})
                    </span>
                  )}
                </div>
                {pred.status === "SETTLED" ? (
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-bold ${
                      (pred.points ?? 0) === 10
                        ? "bg-emerald-500/20 text-emerald-300"
                        : (pred.points ?? 0) === 3
                        ? "bg-sky-500/20 text-sky-300"
                        : "bg-navy-800 text-slate-400"
                    }`}
                  >
                    +{pred.points ?? 0} pts
                  </span>
                ) : (
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
                    Pending
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
