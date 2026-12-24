import type {
  AskResponse,
  BallEvent,
  ChatMessage,
  LeaderboardEntry,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
  User,
} from "../types";

const RAW_API_URL = (import.meta.env.VITE_API_URL as string | undefined)
  ?.trim()
  .replace(/^["']+|["']+$/g, "")
  .trim() ?? "";
export const API_BASE = RAW_API_URL.replace(/\/+$/, "");

export function getWsBaseUrl(): string {
  const configured = (import.meta.env.VITE_WS_URL as string | undefined)
    ?.trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  if (API_BASE) {
    return API_BASE.replace(/^http/i, "ws");
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}`;
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function request<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const { token, headers, ...rest } = options;
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...rest,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(headers ?? {}),
      },
    });
  } catch (err) {
    const detail = err instanceof Error && err.message ? ` (${err.message})` : "";
    throw new ApiError(
      0,
      `Unable to reach the server. Please check your connection or backend CORS configuration${detail}.`,
      "NETWORK_ERROR"
    );
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const errObj = data as { error?: string; message?: string; code?: string } | null;
    throw new ApiError(
      response.status,
      errObj?.error || errObj?.message || `Request failed with status ${response.status}`,
      errObj?.code
    );
  }

  if (data === null) {
    throw new ApiError(response.status, "Invalid response from server.", "INVALID_RESPONSE");
  }

  return data as T;
}

function assertAuthResponse(data: { token?: unknown; user?: unknown }): { token: string; user: User } {
  if (typeof data.token !== "string" || !data.token || !data.user || typeof data.user !== "object") {
    throw new ApiError(500, "Authentication response was incomplete. Please try again.", "INVALID_AUTH_RESPONSE");
  }
  return { token: data.token, user: data.user as User };
}

export const api = {
  health: () => request<{ status: string }>("/api/health"),

  signup: async (payload: { email: string; password: string; name: string }) => {
    const data = await request<{ token?: unknown; user?: unknown }>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return assertAuthResponse(data);
  },

  login: async (payload: { email: string; password: string }) => {
    const data = await request<{ token?: unknown; user?: unknown }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return assertAuthResponse(data);
  },

  me: (token: string) => request<{ user: User }>("/api/auth/me", { token }),

  getMatches: () => request<{ matches: MatchSummary[] }>("/api/matches"),

  getMatch: (matchId: string) => request<{ match: MatchSummary }>(`/api/matches/${encodeURIComponent(matchId)}`),

  getBalls: (matchId: string, since = 0) =>
    request<{ balls: BallEvent[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${encodeURIComponent(String(since))}`
    ),

  getPredictions: (matchId: string, token: string) =>
    request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { token }
    ),

  submitPrediction: (
    matchId: string,
    payload: { innings: number; over: number; bucket: PredictionBucket },
    token: string
  ) =>
    request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {
        method: "POST",
        body: JSON.stringify(payload),
        token,
      }
    ),

  getLeaderboard: (matchId: string) =>
    request<{ matchId: string; leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    ),

  getChat: (matchId: string) =>
    request<{ messages: ChatMessage[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`
    ),

  postChat: (matchId: string, text: string, token: string) =>
    request<{ message: ChatMessage }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      {
        method: "POST",
        body: JSON.stringify({ text }),
        token,
      }
    ),

  askMatch: (matchId: string, question: string) =>
    request<AskResponse>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: "POST",
      body: JSON.stringify({ question }),
    }),

  simulate: (
    matchId: string,
    payload: {
      action?: "step" | "pause" | "resume" | "burst" | "reset_match";
      count?: number;
      extraType?: string;
      runsOffBat?: number;
      isWicket?: boolean;
      wicketType?: string;
    },
    token: string
  ) =>
    request<{ status: string; ball?: BallEvent; match?: { simulatorPaused: boolean } }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      {
        method: "POST",
        body: JSON.stringify(payload),
        token,
      }
    ),
};
