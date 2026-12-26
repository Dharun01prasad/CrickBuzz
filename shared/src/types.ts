export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped';
export type Bucket = '0-5' | '6-10' | '11+';
export type Role = 'fan' | 'admin';

export interface PlayerInfo {
  name: string;
  role: 'bat' | 'wk' | 'ar' | 'bowl';
}

export interface TeamInfo {
  id: string;
  name: string;
  short: string;
  /** Brand colour, hex. */
  color: string;
  players: PlayerInfo[];
}

/** Everything needed to rebuild a match from its balls. One per loop ("cycle") of a match. */
export interface CycleMeta {
  matchId: string;
  cycle: number;
  formatOvers: number;
  teams: [TeamInfo, TeamInfo];
  /** Index into teams of the side batting first. */
  battingFirst: 0 | 1;
  tossWinner: 0 | 1;
  tossDecision: 'bat' | 'bowl';
  venue: string;
  startedAt: number;
}

/** The delivery itself: what happened, without bookkeeping. Produced by the simulator. */
export interface Delivery {
  runsBat: number;
  extraType: ExtraType | null;
  /** Includes the 1-run penalty for wides and no-balls. */
  extraRuns: number;
  wicketKind: WicketKind | null;
  playerOut: string | null;
  fielder: string | null;
}

export interface ScoreSnapshot {
  innings: number;
  battingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number;
  target: number | null;
  requiredRate: number | null;
}

/** A stored, sequenced ball. This exact shape goes over REST and (with type:"ball") over the WebSocket. */
export interface Ball extends Delivery {
  seq: number;
  matchId: string;
  cycle: number;
  innings: number;
  /** 0-based over index: over 3 = balls 3.1 to 3.6. */
  over: number;
  /** The ball number within the over shown as x.y (an illegal delivery shows the ball being re-bowled). */
  ballInOver: number;
  legal: boolean;
  batter: string;
  nonStriker: string;
  bowler: string;
  totalRuns: number;
  score: ScoreSnapshot;
  commentary: string | null;
  /** True when the line came from the LLM rather than the instant template. */
  commentaryAi?: boolean;
  ts: number;
}

export interface UserPublic {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictions: number;
  exact: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  user: { id: string; name: string };
  text: string;
  ts: number;
}

export interface OverTarget {
  innings: number;
  over: number;
}

export interface InningsSummary {
  matchId: string;
  cycle: number;
  innings: number;
  summary: string;
  highlights: string[];
  ts: number;
  /** 'llm' when the AI wrote it, 'template' for the data-only fallback. */
  source?: 'llm' | 'template';
}

/** Messages pushed over the WebSocket. */
export type ServerMessage =
  | ({ type: 'ball' } & Ball)
  | { type: 'hello'; matchId: string; lastSeq: number; replayFrom: number | null; truncated?: boolean; viewers?: number; serverTime: number }
  | { type: 'replay_done'; matchId: string; lastSeq: number }
  | { type: 'commentary'; matchId: string; seq: number; text: string; ai?: boolean }
  | { type: 'cycle'; matchId: string; meta: CycleMeta }
  | ({ type: 'chat' } & ChatMessage)
  | { type: 'over_scored'; matchId: string; cycle: number; innings: number; over: number; runs: number; bucket: Bucket }
  | { type: 'leaderboard'; matchId: string; entries: LeaderboardEntry[] }
  | ({ type: 'innings_summary' } & InningsSummary)
  | { type: 'sim'; matchId: string; running: boolean; intervalMs: number }
  | { type: 'presence'; matchId: string; viewers: number }
  | { type: 'wicket_alert'; matchId: string; seq: number; text: string };
