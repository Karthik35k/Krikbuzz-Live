import { useEffect, useRef, useState } from "react";
import { MessageSquare, Send, ShieldAlert } from "lucide-react";
import { api, ApiError } from "../lib/api";
import type { ChatMessage, User } from "../types";

interface ChatPanelProps {
  matchId: string;
  messages: ChatMessage[];
  onMessageAdded: (msg: ChatMessage) => void;
  user: User | null;
  token: string | null;
  onRequireAuth: () => void;
}

export function ChatPanel({
  matchId,
  messages,
  onMessageAdded,
  user,
  token,
  onRequireAuth,
}: ChatPanelProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ status?: number; text: string } | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setError(null);
    try {
      const res = await api.postChat(matchId, trimmed, token);
      onMessageAdded(res.message);
      setText("");
    } catch (err) {
      if (err instanceof ApiError) {
        setError({ status: err.status, text: err.message });
      } else {
        setError({ text: "Failed to send message. Please try again." });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-[460px] flex-col">
      <div className="flex items-center justify-between pb-2.5">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h3 className="text-sm font-bold text-white">Fan Chat</h3>
        </div>
        <span className="text-[11px] text-slate-400">AI moderated · max 5 / 10s</span>
      </div>

      <div
        className="flex-1 space-y-2 overflow-y-auto rounded-xl border border-navy-700/70 bg-navy-950/70 p-3"
        aria-live="polite"
      >
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <MessageSquare className="h-7 w-7 text-slate-600" aria-hidden="true" />
            <p className="mt-2 text-xs font-medium text-slate-300">Start the conversation</p>
            <p className="mt-1 text-[11px] text-slate-500">
              Share your reactions to every boundary and wicket.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMe = user?.id === msg.userId;
            return (
              <div
                key={msg.id}
                className={`rounded-lg border px-2.5 py-2 text-xs ${
                  isMe
                    ? "border-emerald-500/30 bg-emerald-500/10"
                    : "border-navy-700/60 bg-navy-900/75"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-emerald-200">
                    {msg.userName}
                    {msg.userRole === "ADMIN" && (
                      <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold uppercase text-amber-300">
                        Admin
                      </span>
                    )}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                <p className="mt-1 break-words text-slate-100">{msg.text}</p>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      {error && (
        <div
          role="alert"
          className={`mt-2 flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs ${
            error.status === 429
              ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
              : "border-rose-500/40 bg-rose-500/10 text-rose-200"
          }`}
        >
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {error.status === 422 && <strong>Moderated (422): </strong>}
            {error.status === 429 && <strong>Rate limited (429): </strong>}
            {error.text}
          </span>
        </div>
      )}

      <form onSubmit={handleSend} className="mt-2.5 flex gap-2">
        <label htmlFor="chat-input" className="sr-only">
          Send a chat message
        </label>
        <input
          id="chat-input"
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={500}
          placeholder={user ? "Say something about the match..." : "Log in to join fan chat..."}
          className="min-w-0 flex-1 rounded-xl border border-navy-600 bg-navy-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={sending || (Boolean(user) && !text.trim())}
          aria-label="Send message"
          className="inline-flex shrink-0 items-center justify-center rounded-xl bg-emerald-500 px-3.5 py-2 text-navy-950 transition hover:bg-emerald-400 disabled:opacity-45"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
