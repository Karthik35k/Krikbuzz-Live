import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Bot, MessageSquare, Target, Trophy } from "lucide-react";
import { api, ApiError } from "./lib/api";
import { useMatchStream } from "./hooks/useMatchStream";
import { Header } from "./components/Header";
import { ScoreboardCard } from "./components/Scoreboard";
import { BallFeed } from "./components/BallFeed";
import { PredictionsPanel } from "./components/PredictionsPanel";
import { LeaderboardPanel } from "./components/LeaderboardPanel";
import { ChatPanel } from "./components/ChatPanel";
import { AskMatchPanel } from "./components/AskMatchPanel";
import { AuthModal } from "./components/AuthModal";
import type { ChatMessage, MatchSummary, User } from "./types";

type SideTab = "predict" | "leaderboard" | "chat" | "ask";

const TOKEN_STORAGE_KEY = "krikbuzz_token";

export function App() {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string>("demo");
  const [matchesError, setMatchesError] = useState<string | null>(null);

  const [token, setToken] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [user, setUser] = useState<User | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");

  const [sideTab, setSideTab] = useState<SideTab>("predict");
  const [simBusy, setSimBusy] = useState(false);

  const activeMatch = matches.find((m) => m.id === selectedMatchId) ?? matches[0] ?? null;

  const {
    balls,
    lastSeq,
    scoreboard,
    chatMessages,
    leaderboard,
    lockedOvers,
    connectionStatus,
    replayedCount,
    lastSettlement,
    loading,
    error,
    refreshAuxiliary,
    setChatMessages,
  } = useMatchStream(selectedMatchId);

  // Restore logged-in user session on initial load or token change
  useEffect(() => {
    if (!token) {
      setUser(null);
      return;
    }
    if (user) {
      return;
    }
    void api
      .me(token)
      .then((res) => setUser(res.user))
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          window.localStorage.removeItem(TOKEN_STORAGE_KEY);
          setToken(null);
          setUser(null);
        }
      });
  }, [token, user]);

  // Load match list
  const loadMatches = useCallback(async () => {
    try {
      const res = await api.getMatches();
      setMatches(res.matches);
      setMatchesError(null);
      if (res.matches.length > 0 && !res.matches.some((m) => m.id === selectedMatchId)) {
        setSelectedMatchId(res.matches[0].id);
      }
    } catch (err) {
      setMatchesError(
        err instanceof Error ? err.message : "Unable to reach the Krikbuzz Live server."
      );
    }
  }, [selectedMatchId]);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  const handleAuthSuccess = (newToken: string, newUser: User) => {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
    setToken(newToken);
    setUser(newUser);
  };

  const handleLogout = () => {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken(null);
    setUser(null);
  };

  const openAuth = (mode: "login" | "signup") => {
    setAuthMode(mode);
    setAuthModalOpen(true);
  };

  const handleAdminSimulate = async (payload: {
    action?: "step" | "pause" | "resume" | "burst" | "reset_match";
    extraType?: string;
    runsOffBat?: number;
    isWicket?: boolean;
  }) => {
    if (!token || user?.role !== "ADMIN") return;
    setSimBusy(true);
    try {
      await api.simulate(selectedMatchId, payload, token);
      await loadMatches();
      await refreshAuxiliary();
    } catch {
      // handled silently in control bar
    } finally {
      setSimBusy(false);
    }
  };

  const handleChatMessageAdded = (msg: ChatMessage) => {
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === msg.id)) return prev;
      return [...prev, msg].slice(-200);
    });
  };

  const sideTabs: Array<{ key: SideTab; label: string; icon: React.ReactNode }> = [
    { key: "predict", label: "Predict", icon: <Target className="h-3.5 w-3.5" aria-hidden="true" /> },
    { key: "leaderboard", label: "Board", icon: <Trophy className="h-3.5 w-3.5" aria-hidden="true" /> },
    { key: "chat", label: "Chat", icon: <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" /> },
    { key: "ask", label: "Ask AI", icon: <Bot className="h-3.5 w-3.5" aria-hidden="true" /> },
  ];

  return (
    <div className="min-h-screen bg-navy-950 text-slate-100">
      <Header
        matches={matches}
        selectedMatchId={selectedMatchId}
        onSelectMatch={setSelectedMatchId}
        connectionStatus={connectionStatus}
        lastSeq={lastSeq}
        user={user}
        onOpenAuth={openAuth}
        onLogout={handleLogout}
      />

      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 sm:py-6">
        {(matchesError || error) && (
          <div
            role="alert"
            className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{matchesError || error}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                void loadMatches();
                void refreshAuxiliary();
              }}
              className="rounded-lg border border-rose-400/40 px-2.5 py-1 font-semibold hover:bg-rose-500/20"
            >
              Retry
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Primary Column: Scoreboard + Ball-by-Ball Feed */}
          <div className="space-y-5 lg:col-span-7 xl:col-span-8">
            <ScoreboardCard
              match={activeMatch}
              scoreboard={scoreboard}
              balls={balls}
              user={user}
              simBusy={simBusy}
              onAdminSimulate={handleAdminSimulate}
            />

            {lastSettlement && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200"
              >
                <span>
                  Over <strong>{lastSettlement.over}</strong> completed:{" "}
                  <strong className="font-mono">{lastSettlement.actualRuns} runs</strong> (bucket{" "}
                  <strong className="font-mono">{lastSettlement.actualBucket}</strong>). Predictions
                  settled and leaderboard updated!
                </span>
              </div>
            )}

            <BallFeed balls={balls} loading={loading} replayedCount={replayedCount} />
          </div>

          {/* Interactive Column: Predict / Leaderboard / Chat / Ask AI */}
          <aside className="lg:col-span-5 xl:col-span-4">
            <div className="glass-panel sticky top-[76px] rounded-2xl p-4">
              <nav
                aria-label="Match interaction panels"
                className="mb-4 grid grid-cols-4 gap-1 rounded-xl bg-navy-950/90 p-1"
              >
                {sideTabs.map((t) => {
                  const active = sideTab === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setSideTab(t.key)}
                      aria-current={active ? "page" : undefined}
                      className={`inline-flex flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 text-[11px] font-semibold transition sm:flex-row sm:text-xs ${
                        active
                          ? "bg-emerald-500 text-navy-950"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      {t.icon}
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </nav>

              {sideTab === "predict" && (
                <PredictionsPanel
                  matchId={selectedMatchId}
                  totalOvers={activeMatch?.totalOvers ?? 20}
                  scoreboard={scoreboard}
                  lockedOvers={lockedOvers}
                  lastSettlement={lastSettlement}
                  user={user}
                  token={token}
                  onRequireAuth={() => openAuth("login")}
                />
              )}

              {sideTab === "leaderboard" && (
                <LeaderboardPanel leaderboard={leaderboard} currentUser={user} />
              )}

              {sideTab === "chat" && (
                <ChatPanel
                  matchId={selectedMatchId}
                  messages={chatMessages}
                  onMessageAdded={handleChatMessageAdded}
                  user={user}
                  token={token}
                  onRequireAuth={() => openAuth("login")}
                />
              )}

              {sideTab === "ask" && <AskMatchPanel matchId={selectedMatchId} />}
            </div>
          </aside>
        </div>
      </main>

      <footer className="mt-8 border-t border-navy-800/80 py-5 text-center text-xs text-slate-500">
        Krikbuzz Live · PostgreSQL + Prisma + WebSockets + Grounded AI Commentary
      </footer>

      <AuthModal
        open={authModalOpen}
        initialMode={authMode}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />
    </div>
  );
}

export default App;
