import { useSyncExternalStore } from 'react';
import {
  applyBall,
  cloneScore,
  createScore,
  milestonesFor,
  type Ball,
  type Bucket,
  type ChatMessage,
  type CycleMeta,
  type InningsSummary,
  type LeaderboardEntry,
  type MatchScore,
  type Milestone,
  type OverTarget,
  type ServerMessage,
} from '@krik/shared';
import { api } from './api';

export type BallListener = (b: Ball, milestones: Milestone[]) => void;

export type ConnState = 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface OverResult {
  cycle: number;
  innings: number;
  over: number;
  runs: number;
  bucket: Bucket;
  ts: number;
}

export interface LiveState {
  matchId: string;
  title: string;
  loading: boolean;
  error: string | null;
  conn: ConnState;
  score: MatchScore | null;
  /** Recent balls, oldest first (capped). */
  balls: Ball[];
  lastSeq: number;
  viewers: number;
  chat: ChatMessage[];
  leaderboard: LeaderboardEntry[];
  overResults: OverResult[];
  summaries: InningsSummary[];
  sim: { running: boolean; intervalMs: number } | null;
  lastBallAt: number;
  /** Bumps when the user's predictions may have changed (over scored, new cycle). */
  predictionsVersion: number;
  /** Set when we fell back to a cached copy because the network is down. */
  stale: boolean;
}

const MAX_BALLS = 300;
const MAX_CHAT = 150;
const CACHE_KEY = (id: string) => `krik.cache.${id}`;

interface MatchResponse {
  match: {
    id: string;
    title: string;
    lastSeq: number;
    viewers: number;
    meta: CycleMeta;
    scorecard: Omit<MatchScore, 'meta' | 'lastSeq'>;
    sim: { running: boolean; intervalMs: number } | null;
    summaries: InningsSummary[];
  };
}

type Listener = () => void;

/**
 * Owns the live connection for one match: initial REST load, then a WebSocket that resumes from
 * the last seq we have. Missed balls arrive in order on reconnect, so the scoreboard is always
 * exactly the reducer applied to every ball.
 */
export class LiveStore {
  private state: LiveState;
  private listeners = new Set<Listener>();
  private ws: WebSocket | null = null;
  private retries = 0;
  private retryTimer: number | null = null;
  private stopped = false;
  private ballListeners = new Set<BallListener>();

  constructor(matchId: string) {
    this.state = {
      matchId,
      title: '',
      loading: true,
      error: null,
      conn: 'connecting',
      score: null,
      balls: [],
      lastSeq: 0,
      viewers: 0,
      chat: [],
      leaderboard: [],
      overResults: [],
      summaries: [],
      sim: null,
      lastBallAt: 0,
      predictionsVersion: 0,
      stale: false,
    };
  }

  get = () => this.state;

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  /** Called for each live ball (not replayed history), with any milestones it brought up. */
  onBall(l: BallListener) {
    this.ballListeners.add(l);
    return () => {
      this.ballListeners.delete(l);
    };
  }

  private set(patch: Partial<LiveState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  async start() {
    this.stopped = false;
    window.addEventListener('online', this.onOnline);
    window.addEventListener('offline', this.onOffline);
    document.addEventListener('visibilitychange', this.onVisible);
    await this.load();
  }

  stop() {
    this.stopped = true;
    window.removeEventListener('online', this.onOnline);
    window.removeEventListener('offline', this.onOffline);
    document.removeEventListener('visibilitychange', this.onVisible);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.ws?.close();
  }

  /** Full (re)load from REST, then open the socket from the newest seq we know. */
  async load() {
    const id = this.state.matchId;
    try {
      const [m, recent, chat, board] = await Promise.all([
        api<MatchResponse>(`/api/matches/${id}`),
        api<{ balls: Ball[] }>(`/api/matches/${id}/recent?limit=150`),
        api<{ messages: ChatMessage[] }>(`/api/matches/${id}/chat?limit=60`).catch(() => ({ messages: [] })),
        api<{ leaderboard: LeaderboardEntry[] }>(`/api/matches/${id}/leaderboard`).catch(() => ({ leaderboard: [] })),
      ]);
      const score: MatchScore = { meta: m.match.meta, ...m.match.scorecard, lastSeq: m.match.lastSeq } as MatchScore;
      this.set({
        title: m.match.title,
        loading: false,
        error: null,
        score,
        balls: recent.balls,
        lastSeq: m.match.lastSeq,
        viewers: Math.max(m.match.viewers ?? 0, this.state.viewers), // the socket hello may have landed first
        chat: chat.messages,
        leaderboard: board.leaderboard,
        sim: m.match.sim,
        summaries: m.match.summaries ?? [],
        lastBallAt: recent.balls.length ? recent.balls[recent.balls.length - 1].ts : 0,
        stale: false,
      });
      this.saveCache();
      this.connect();
    } catch (e) {
      if (this.restoreCache()) {
        this.set({ loading: false, stale: true, conn: navigator.onLine ? 'reconnecting' : 'offline' });
      } else {
        this.set({ loading: false, error: (e as Error).message || 'Could not load the match' });
      }
      this.scheduleReconnect(true);
    }
  }

  private connect() {
    if (this.stopped) return;
    this.ws?.close();
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws?matchId=${encodeURIComponent(this.state.matchId)}&since=${this.state.lastSeq}`);
    this.ws = ws;
    this.set({ conn: this.state.conn === 'live' ? 'live' : this.retries ? 'reconnecting' : 'connecting' });
    ws.onopen = () => {
      this.retries = 0;
    };
    ws.onmessage = (ev) => {
      try {
        this.handle(JSON.parse(ev.data) as ServerMessage);
      } catch {
        /* ignore malformed frames */
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.stopped) return;
      this.set({ conn: navigator.onLine ? 'reconnecting' : 'offline' });
      this.scheduleReconnect(false);
    };
  }

  private scheduleReconnect(fullReload: boolean) {
    if (this.stopped || this.retryTimer) return;
    const base = Math.min(10_000, 500 * 2 ** this.retries);
    const delay = base / 2 + Math.random() * base; // jitter: spread a reconnect storm
    this.retries++;
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      if (fullReload || !this.state.score) void this.load();
      else this.connect();
    }, delay);
  }

  private onOnline = () => {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retries = 0;
    if (!this.ws) void (this.state.score && !this.state.stale ? this.connect() : this.load());
  };

  private onOffline = () => this.set({ conn: 'offline' });

  private onVisible = () => {
    if (document.visibilityState === 'visible' && !this.ws && !this.stopped) this.onOnline();
  };

  private handle(msg: ServerMessage) {
    switch (msg.type) {
      case 'hello':
        if (msg.viewers) this.set({ viewers: msg.viewers });
        if (msg.truncated) {
          // Away longer than the server's replay window: rebuild the current match from REST instead.
          const old = this.ws;
          this.ws = null; // detach first, so its close event doesn't schedule a reconnect
          old?.close();
          void this.load();
          return;
        }
        this.set({ conn: msg.replayFrom === null ? 'live' : this.state.conn });
        return;
      case 'replay_done':
        this.set({ conn: 'live', stale: false });
        this.saveCache();
        return;
      case 'ball':
        return this.onBallMsg(msg);
      case 'commentary': {
        const i = this.state.balls.findIndex((b) => b.seq === msg.seq);
        if (i === -1) return;
        const balls = this.state.balls.slice();
        balls[i] = { ...balls[i], commentary: msg.text, commentaryAi: !!msg.ai };
        this.set({ balls });
        return;
      }
      case 'cycle':
        if (!this.state.score || msg.meta.cycle > this.state.score.meta.cycle) {
          const score = createScore(msg.meta);
          score.lastSeq = this.state.lastSeq;
          this.set({ score, predictionsVersion: this.state.predictionsVersion + 1 });
        }
        return;
      case 'chat':
        if (this.state.chat.some((c) => c.id === msg.id)) return;
        this.set({ chat: [...this.state.chat, { id: msg.id, matchId: msg.matchId, user: msg.user, text: msg.text, ts: msg.ts }].slice(-MAX_CHAT) });
        return;
      case 'leaderboard':
        this.set({ leaderboard: msg.entries });
        return;
      case 'over_scored':
        this.set({
          overResults: [{ cycle: msg.cycle, innings: msg.innings, over: msg.over, runs: msg.runs, bucket: msg.bucket, ts: Date.now() }, ...this.state.overResults].slice(0, 12),
          predictionsVersion: this.state.predictionsVersion + 1,
        });
        return;
      case 'innings_summary':
        this.set({ summaries: [msg, ...this.state.summaries.filter((s) => !(s.cycle === msg.cycle && s.innings === msg.innings))].slice(0, 4) });
        return;
      case 'presence':
        this.set({ viewers: msg.viewers });
        return;
      case 'sim':
        this.set({ sim: { running: msg.running, intervalMs: msg.intervalMs } });
        return;
    }
  }

  private onBallMsg(msg: Extract<ServerMessage, { type: 'ball' }>) {
    const { type: _t, ...ball } = msg;
    const s = this.state;
    if (ball.seq <= s.lastSeq) return; // duplicate
    if (ball.seq !== s.lastSeq + 1 && s.lastSeq !== 0) {
      // A gap should never happen (the server replays), but if it does, resume from what we have.
      this.ws?.close();
      return;
    }
    if (!s.score || ball.cycle !== s.score.meta.cycle) {
      // We missed a cycle boundary: rebuild from REST.
      this.set({ lastSeq: ball.seq - 1 });
      void this.load();
      return;
    }
    const score = cloneScore(s.score);
    try {
      applyBall(score, ball);
    } catch {
      void this.load();
      return;
    }
    const prior = s.balls.filter((b) => b.seq < ball.seq);
    const balls = prior.length >= MAX_BALLS ? [...prior.slice(-MAX_BALLS + 1), ball] : [...prior, ball];
    this.set({ score, balls, lastSeq: ball.seq, lastBallAt: Date.now() });
    const moments = this.ballListeners.size ? milestonesFor(s.score, score, ball) : [];
    for (const l of this.ballListeners) l(ball, moments);
    if (ball.seq % 6 === 0) this.saveCache();
  }

  /** Offline support: the last scorecard is kept locally and shown when the network is down. */
  private saveCache() {
    const s = this.state;
    if (!s.score) return;
    try {
      localStorage.setItem(
        CACHE_KEY(s.matchId),
        JSON.stringify({ title: s.title, score: s.score, balls: s.balls.slice(-60), lastSeq: s.lastSeq, savedAt: Date.now(), summaries: s.summaries }),
      );
    } catch {
      /* quota */
    }
  }

  private restoreCache(): boolean {
    try {
      const raw = localStorage.getItem(CACHE_KEY(this.state.matchId));
      if (!raw) return false;
      const c = JSON.parse(raw);
      this.set({ title: c.title, score: c.score, balls: c.balls, lastSeq: c.lastSeq, summaries: c.summaries ?? [], lastBallAt: c.savedAt });
      return true;
    } catch {
      return false;
    }
  }

  cachedAt(): number | null {
    try {
      const raw = localStorage.getItem(CACHE_KEY(this.state.matchId));
      return raw ? (JSON.parse(raw).savedAt as number) : null;
    } catch {
      return null;
    }
  }
}

let store: LiveStore | null = null;
export function getStore(matchId: string): LiveStore {
  if (!store || store.get().matchId !== matchId) {
    store?.stop();
    store = new LiveStore(matchId);
    void store.start();
  }
  return store;
}

export function useLive<T>(s: LiveStore, select: (st: LiveState) => T): T {
  return useSyncExternalStore(s.subscribe, () => select(s.get()));
}

export type { OverTarget };
