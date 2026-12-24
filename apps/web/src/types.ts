export type UserRole = "FAN" | "ADMIN";
export type PredictionBucket = "0-5" | "6-10" | "11+";
export type ConnectionStatus = "connecting" | "replaying" | "live" | "reconnecting" | "offline";

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt?: string;
}

export interface Scoreboard {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRunRate: number | null;
  battingTeam: string;
  bowlingTeam: string;
  currentInnings: number;
  displayInnings: number;
  currentOver: number;
  statusText: string;
  status: string;
  cycle: number;
  extras: number;
  wides: number;
  noBalls: number;
  byes?: number;
  legByes?: number;
  fours: number;
  sixes: number;
}

export interface InningsSummary {
  id: string;
  inningsNumber: number;
  displayInnings: number;
  cycle: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  fours: number;
  sixes: number;
  target: number | null;
  status: string;
}

export interface MatchSummary {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  teamAShort: string;
  teamBShort: string;
  venue: string;
  format: string;
  totalOvers: number;
  status: string;
  cycle: number;
  currentInnings: number;
  displayInnings: number;
  currentOver: number;
  lastSeq: number;
  winner: string | null;
  statusText: string;
  simulatorPaused: boolean;
  scoreboard: Scoreboard | null;
  innings: InningsSummary[];
}

export interface BallEvent {
  type: "ball";
  seq: number;
  matchId: string;
  ballId: string;
  innings: number;
  displayInnings: number;
  over: number;
  ballInOver: number;
  legalBall: boolean;
  runsOffBat: number;
  extras: number;
  extraType: "NONE" | "WIDE" | "NO_BALL" | "BYE" | "LEG_BYE" | string;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  batter: string;
  bowler: string;
  dismissedBatter: string | null;
  isFour: boolean;
  isSix: boolean;
  summary: string;
  commentary?: string | null;
  commentaryProvider?: string | null;
  replayed?: boolean;
  createdAt: string;
  scoreboard?: Scoreboard;
}

export interface PredictionRecord {
  id: string;
  userId: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  points: number | null;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  status: "PENDING" | "SETTLED";
  settledAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactHits: number;
  adjacentHits: number;
  totalPredictions: number;
  settledPredictions: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: string;
  text: string;
  createdAt: string;
}

export interface AskResponse {
  answer: string;
  grounded?: boolean;
  refused?: boolean;
  provider?: string;
}
