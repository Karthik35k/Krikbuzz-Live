import { LogOut, Radio, Shield, User as UserIcon, Wifi, WifiOff } from "lucide-react";
import type { ConnectionStatus, MatchSummary, User } from "../types";

interface HeaderProps {
  matches: MatchSummary[];
  selectedMatchId: string;
  onSelectMatch: (id: string) => void;
  connectionStatus: ConnectionStatus;
  lastSeq: number;
  user: User | null;
  onOpenAuth: (mode: "login" | "signup") => void;
  onLogout: () => void;
}

const STATUS_META: Record<
  ConnectionStatus,
  { label: string; dot: string; text: string; bg: string }
> = {
  live: {
    label: "Live",
    dot: "bg-emerald-400 animate-live-dot",
    text: "text-emerald-300",
    bg: "border-emerald-500/40 bg-emerald-500/10",
  },
  replaying: {
    label: "Syncing",
    dot: "bg-sky-400 animate-pulse",
    text: "text-sky-300",
    bg: "border-sky-500/40 bg-sky-500/10",
  },
  connecting: {
    label: "Connecting",
    dot: "bg-amber-400 animate-pulse",
    text: "text-amber-300",
    bg: "border-amber-500/40 bg-amber-500/10",
  },
  reconnecting: {
    label: "Reconnecting",
    dot: "bg-amber-400 animate-pulse",
    text: "text-amber-300",
    bg: "border-amber-500/40 bg-amber-500/10",
  },
  offline: {
    label: "Offline",
    dot: "bg-rose-400",
    text: "text-rose-300",
    bg: "border-rose-500/40 bg-rose-500/10",
  },
};

export function Header({
  matches,
  selectedMatchId,
  onSelectMatch,
  connectionStatus,
  lastSeq,
  user,
  onOpenAuth,
  onLogout,
}: HeaderProps) {
  const status = STATUS_META[connectionStatus];

  return (
    <header className="sticky top-0 z-30 border-b border-navy-700/70 bg-navy-950/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 text-navy-950 shadow-glow">
            <Radio className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-base font-extrabold tracking-tight text-white sm:text-lg">
                Krikbuzz <span className="text-emerald-400">Live</span>
              </span>
              <span className="hidden rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300 sm:inline-block">
                Match Center
              </span>
            </div>
            {matches.length > 1 ? (
              <select
                aria-label="Select match"
                value={selectedMatchId}
                onChange={(e) => onSelectMatch(e.target.value)}
                className="mt-0.5 bg-transparent text-xs text-slate-400 focus:outline-none"
              >
                {matches.map((m) => (
                  <option key={m.id} value={m.id} className="bg-navy-900 text-slate-100">
                    {m.title}
                  </option>
                ))}
              </select>
            ) : (
              <p className="hidden truncate text-xs text-slate-400 sm:block">
                Real-time cricket stream · Ball replay · AI insights
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <div
            role="status"
            aria-live="polite"
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${status.bg} ${status.text}`}
          >
            <span className={`h-2 w-2 rounded-full ${status.dot}`} aria-hidden="true" />
            {connectionStatus === "offline" ? (
              <WifiOff className="h-3.5 w-3.5 sm:hidden" aria-hidden="true" />
            ) : (
              <Wifi className="hidden h-3.5 w-3.5 sm:inline" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{status.label}</span>
            {lastSeq > 0 && (
              <span className="font-mono text-[11px] opacity-80">#{lastSeq}</span>
            )}
          </div>

          {user ? (
            <div className="flex items-center gap-2">
              <div className="hidden items-center gap-2 rounded-full border border-navy-600/80 bg-navy-800/80 px-3 py-1.5 text-xs sm:flex">
                {user.role === "ADMIN" ? (
                  <Shield className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                ) : (
                  <UserIcon className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                )}
                <span className="max-w-[120px] truncate font-medium text-slate-100">
                  {user.name}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                    user.role === "ADMIN"
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-emerald-500/20 text-emerald-300"
                  }`}
                >
                  {user.role}
                </span>
              </div>
              <button
                type="button"
                onClick={onLogout}
                aria-label="Sign out"
                className="inline-flex items-center gap-1.5 rounded-lg border border-navy-600 bg-navy-800 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-200"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onOpenAuth("login")}
                className="rounded-lg border border-navy-600 bg-navy-800 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-emerald-500/40 hover:text-white"
              >
                Log in
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth("signup")}
                className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-navy-950 transition hover:bg-emerald-400"
              >
                Sign up
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
