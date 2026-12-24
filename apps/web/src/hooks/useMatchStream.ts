import { useCallback, useEffect, useRef, useState } from "react";
import { api, getWsBaseUrl } from "../lib/api";
import {
  applyCommentaryUpdate,
  createBallState,
  mergeBalls,
  type BallDeduperState,
} from "../lib/ballStream";
import type {
  BallEvent,
  ChatMessage,
  ConnectionStatus,
  LeaderboardEntry,
  Scoreboard,
} from "../types";

interface UseMatchStreamResult {
  balls: BallEvent[];
  lastSeq: number;
  scoreboard: Scoreboard | null;
  chatMessages: ChatMessage[];
  leaderboard: LeaderboardEntry[];
  lockedOvers: Set<string>;
  connectionStatus: ConnectionStatus;
  replayedCount: number;
  lastSettlement: { innings: number; over: number; actualRuns: number; actualBucket: string } | null;
  loading: boolean;
  error: string | null;
  refreshAuxiliary: () => Promise<void>;
  setLeaderboard: React.Dispatch<React.SetStateAction<LeaderboardEntry[]>>;
  setChatMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
}

export function useMatchStream(matchId: string | null): UseMatchStreamResult {
  const [ballState, setBallState] = useState<BallDeduperState>(createBallState);
  const [scoreboard, setScoreboard] = useState<Scoreboard | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [lockedOvers, setLockedOvers] = useState<Set<string>>(() => new Set());
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("connecting");
  const [replayedCount, setReplayedCount] = useState(0);
  const [lastSettlement, setLastSettlement] =
    useState<UseMatchStreamResult["lastSettlement"]>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const lastSeqRef = useRef(0);
  const isReplayingRef = useRef(false);
  const bufferedBallsRef = useRef<BallEvent[]>([]);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const mountedRef = useRef(true);

  const refreshAuxiliary = useCallback(async () => {
    if (!matchId) return;
    try {
      const [matchRes, chatRes, lbRes] = await Promise.all([
        api.getMatch(matchId),
        api.getChat(matchId),
        api.getLeaderboard(matchId),
      ]);
      if (!mountedRef.current) return;
      if (matchRes.match.scoreboard) {
        setScoreboard(matchRes.match.scoreboard);
      }
      setChatMessages(chatRes.messages);
      setLeaderboard(lbRes.leaderboard);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : "Failed to load match data");
    }
  }, [matchId]);

  useEffect(() => {
    mountedRef.current = true;
    if (!matchId) return;

    // Reset state when switching matches
    lastSeqRef.current = 0;
    bufferedBallsRef.current = [];
    isReplayingRef.current = false;
    reconnectAttemptRef.current = 0;
    setBallState(createBallState());
    setScoreboard(null);
    setChatMessages([]);
    setLeaderboard([]);
    setLockedOvers(new Set());
    setLastSettlement(null);
    setReplayedCount(0);
    setError(null);
    setLoading(true);
    setConnectionStatus("connecting");

    const ingestBalls = (incoming: BallEvent[]) => {
      if (incoming.length === 0) return;
      setBallState((prev) => {
        const next = mergeBalls(prev, incoming);
        lastSeqRef.current = next.lastSeq;
        return next;
      });
      const latestWithBoard = [...incoming].reverse().find((b) => b.scoreboard);
      if (latestWithBoard?.scoreboard) {
        setScoreboard(latestWithBoard.scoreboard);
      }
      setLockedOvers((prev) => {
        const next = new Set(prev);
        let changed = false;
        for (const ball of incoming) {
          const key = `${ball.innings}:${ball.over}`;
          if (!next.has(key)) {
            next.add(key);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    };

    const connectWebSocket = () => {
      if (!mountedRef.current) return;

      const wsBase = getWsBaseUrl();
      const since = lastSeqRef.current;
      const url = `${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(String(since))}`;

      isReplayingRef.current = true;
      bufferedBallsRef.current = [];
      setConnectionStatus(reconnectAttemptRef.current > 0 ? "reconnecting" : "connecting");

      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!mountedRef.current) {
          ws.close();
          return;
        }
        reconnectAttemptRef.current = 0;
        setConnectionStatus("replaying");
        setError(null);
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        const type = msg.type;
        if (type === "connected") {
          setConnectionStatus("replaying");
          return;
        }

        if (type === "ball") {
          const ball = msg as unknown as BallEvent;
          if (ball.replayed) {
            ingestBalls([ball]);
          } else if (isReplayingRef.current) {
            bufferedBallsRef.current.push(ball);
          } else {
            ingestBalls([ball]);
          }
          setLoading(false);
          return;
        }

        if (type === "replay_complete") {
          isReplayingRef.current = false;
          const buffered = bufferedBallsRef.current;
          bufferedBallsRef.current = [];
          if (buffered.length > 0) {
            ingestBalls(buffered);
          }
          const count = Number(msg.replayedCount ?? 0);
          if (count > 0) {
            setReplayedCount(count);
          }
          setConnectionStatus("live");
          setLoading(false);
          return;
        }

        if (type === "commentary") {
          const seq = Number(msg.seq);
          const text = String(msg.text ?? "");
          const provider = String(msg.provider ?? "deterministic");
          if (Number.isFinite(seq) && text) {
            setBallState((prev) => applyCommentaryUpdate(prev, seq, text, provider));
          }
          return;
        }

        if (type === "chat") {
          const message = msg.message as ChatMessage | undefined;
          if (message?.id) {
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === message.id)) return prev;
              return [...prev, message].slice(-200);
            });
          }
          return;
        }

        if (type === "leaderboard") {
          const nextLb = msg.leaderboard as LeaderboardEntry[] | undefined;
          if (Array.isArray(nextLb)) {
            setLeaderboard(nextLb);
          }
          return;
        }

        if (type === "prediction_locked") {
          const key = `${msg.innings}:${msg.over}`;
          setLockedOvers((prev) => {
            if (prev.has(key)) return prev;
            const next = new Set(prev);
            next.add(key);
            return next;
          });
          return;
        }

        if (type === "prediction_settled") {
          setLastSettlement({
            innings: Number(msg.innings),
            over: Number(msg.over),
            actualRuns: Number(msg.actualRuns),
            actualBucket: String(msg.actualBucket),
          });
          return;
        }
      };

      ws.onclose = () => {
        if (!mountedRef.current) return;
        wsRef.current = null;
        isReplayingRef.current = false;
        const attempt = reconnectAttemptRef.current;
        reconnectAttemptRef.current = attempt + 1;
        setConnectionStatus(attempt >= 5 ? "offline" : "reconnecting");

        // Exponential backoff capped at 8s with small jitter
        const delay = Math.min(8000, 600 * Math.pow(1.6, attempt)) + Math.floor(Math.random() * 250);
        reconnectTimerRef.current = window.setTimeout(connectWebSocket, delay);
      };

      ws.onerror = () => {
        // onclose handles reconnect
      };
    };

    // Initial HTTP load for instant scoreboard/chat/leaderboard + fallback catch-up
    void (async () => {
      try {
        await refreshAuxiliary();
      } finally {
        if (mountedRef.current) {
          setLoading(false);
        }
      }
      connectWebSocket();
    })();

    return () => {
      mountedRef.current = false;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [matchId, refreshAuxiliary]);

  return {
    balls: ballState.balls,
    lastSeq: ballState.lastSeq,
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
    setLeaderboard,
    setChatMessages,
  };
}
