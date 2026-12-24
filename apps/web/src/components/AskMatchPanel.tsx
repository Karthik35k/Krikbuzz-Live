import { useState } from "react";
import { Bot, Send, ShieldCheck, ShieldX } from "lucide-react";
import { api, ApiError } from "../lib/api";

interface QaEntry {
  id: string;
  question: string;
  answer: string;
  refused?: boolean;
  provider?: string;
}

interface AskMatchPanelProps {
  matchId: string;
}

const SUGGESTIONS = [
  "What is the current score and run rate?",
  "How many extras, wides, and no-balls?",
  "Who are the top batters?",
  "What happened in the last over?",
  "What is the weather forecast?",
];

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaEntry[]>([]);

  const submitQuestion = async (qText: string) => {
    const trimmed = qText.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.askMatch(matchId, trimmed);
      setHistory((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          question: trimmed,
          answer: res.answer,
          refused: res.refused,
          provider: res.provider,
        },
        ...prev,
      ]);
      setQuestion("");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not get an answer right now."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h3 className="text-sm font-bold text-white">Ask the Match</h3>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
          <ShieldCheck className="h-3 w-3" aria-hidden="true" /> Grounded
        </span>
      </div>

      <p className="text-xs text-slate-400">
        Answers are calculated strictly from stored match deliveries. Unsupported questions are
        refused instead of guessing.
      </p>

      <div className="flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={loading}
            onClick={() => void submitQuestion(s)}
            className="rounded-full border border-navy-600 bg-navy-900 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-200 disabled:opacity-50"
          >
            {s}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(question);
        }}
        className="flex gap-2"
      >
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a question about the match
        </label>
        <input
          id="ask-match-input"
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, overs, extras, batters..."
          maxLength={400}
          className="min-w-0 flex-1 rounded-xl border border-navy-600 bg-navy-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || question.trim().length < 2}
          aria-label="Ask question"
          className="inline-flex shrink-0 items-center justify-center rounded-xl bg-emerald-500 px-3.5 py-2 text-navy-950 transition hover:bg-emerald-400 disabled:opacity-45"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
        >
          {error}
        </p>
      )}

      {loading && (
        <div className="animate-pulse rounded-xl border border-navy-700 bg-navy-900/60 px-3 py-3 text-xs text-slate-400">
          Querying persisted match statistics...
        </div>
      )}

      <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
        {history.length === 0 && !loading ? (
          <div className="rounded-xl border border-dashed border-navy-700 py-8 text-center text-xs text-slate-500">
            Tap a prompt above or ask your own match question.
          </div>
        ) : (
          history.map((item) => (
            <div
              key={item.id}
              className="rounded-xl border border-navy-700/70 bg-navy-900/70 p-3 text-xs"
            >
              <p className="font-semibold text-white">{item.question}</p>
              <p
                className={`mt-1.5 leading-relaxed ${
                  item.refused ? "text-amber-200" : "text-emerald-100"
                }`}
              >
                {item.answer}
              </p>
              <div className="mt-2 flex items-center gap-2 text-[10px]">
                {item.refused ? (
                  <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-300">
                    <ShieldX className="h-3 w-3" aria-hidden="true" /> Refused (out of scope)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-300">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" /> Grounded in DB
                  </span>
                )}
                {item.provider && (
                  <span className="rounded bg-navy-800 px-1.5 py-0.5 font-mono text-slate-400">
                    {item.provider}
                  </span>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
