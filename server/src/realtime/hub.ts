import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import type { Ball, ServerMessage } from '@krik/shared';
import type { Bus } from './bus.js';

interface Client {
  ws: WebSocket;
  matchId: string;
  /** Highest ball seq delivered to this client. */
  lastSeq: number;
  /** While true, live messages are queued instead of sent (replay in progress). */
  replaying: boolean;
  queue: Array<{ raw: string; msg: ServerMessage }>;
  alive: boolean;
}

export interface HubDeps {
  bus: Bus;
  /** Most balls a reconnect replays (default REPLAY_WINDOW). */
  replayWindow?: number;
  instanceId: string;
  /** Balls after `since`, ascending, at most `limit`. */
  ballsSince(matchId: string, since: number, limit: number): Promise<Ball[]>;
  matchExists(matchId: string): boolean;
  lastSeq(matchId: string): number;
  /** Fans watching across all instances, as last counted (for the hello message). */
  viewers?(matchId: string): number;
  log: { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };
}

const REPLAY_PAGE = 500;
/**
 * Replay covers at most the last REPLAY_WINDOW balls (~40 min of play). The demo loops forever, so
 * `since=0` would otherwise mean tens of thousands of balls per socket. Older history stays available,
 * paginated, from GET /api/matches/:id/balls. The hello message says when the window applied.
 */
export const REPLAY_WINDOW = 1000;

const MAX_BUFFERED = 4 * 1024 * 1024; // drop a client that falls this far behind; it reconnects with ?since
const HEARTBEAT_MS = 25_000;

export class Hub {
  private wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 4096 });
  private rooms = new Map<string, Set<Client>>();
  private heartbeat?: NodeJS.Timeout;
  private presenceTimer?: NodeJS.Timeout;

  constructor(private deps: HubDeps) {
    deps.bus.onMessage((matchId, raw, msg) => this.broadcast(matchId, raw, msg));
  }

  attach(server: Server) {
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname !== '/ws' && url.pathname !== '/ws/') return; // let other upgrade handlers (or none) deal with it
      const matchId = url.searchParams.get('matchId') ?? 'demo';
      if (!this.deps.matchExists(matchId)) {
        socket.write('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n');
        socket.destroy();
        return;
      }
      const sinceRaw = url.searchParams.get('since');
      const since = sinceRaw !== null && sinceRaw !== '' && Number.isFinite(Number(sinceRaw)) ? Math.max(0, Math.floor(Number(sinceRaw))) : null;
      this.wss.handleUpgrade(req, socket, head, (ws) => void this.onConnection(ws, matchId, since));
    });

    this.heartbeat = setInterval(() => {
      for (const room of this.rooms.values())
        for (const c of room) {
          if (!c.alive) {
            c.ws.terminate();
            continue;
          }
          c.alive = false;
          try {
            c.ws.ping();
          } catch {
            /* closed */
          }
        }
    }, HEARTBEAT_MS);
    this.heartbeat.unref();

    this.presenceTimer = setInterval(() => void this.publishPresence(), 5_000);
    this.presenceTimer.unref();
  }

  private async onConnection(ws: WebSocket, matchId: string, requested: number | null) {
    const floor = Math.max(0, this.deps.lastSeq(matchId) - (this.deps.replayWindow ?? REPLAY_WINDOW));
    const since = requested === null ? null : Math.max(requested, floor);
    const client: Client = { ws, matchId, lastSeq: since ?? -1, replaying: since !== null, queue: [], alive: true };
    // Join the room first, so nothing published during the replay query is missed: it is queued.
    let room = this.rooms.get(matchId);
    if (!room) this.rooms.set(matchId, (room = new Set()));
    room.add(client);

    ws.on('pong', () => (client.alive = true));
    ws.on('message', (data) => {
      client.alive = true;
      const s = data.toString();
      if (s === 'ping' || s.includes('"ping"')) this.send(client, JSON.stringify({ type: 'pong', ts: Date.now() }));
    });
    ws.on('close', () => room!.delete(client));
    ws.on('error', () => room!.delete(client));

    this.send(
      client,
      JSON.stringify({
        type: 'hello',
        matchId,
        lastSeq: this.deps.lastSeq(matchId),
        replayFrom: since,
        truncated: requested !== null && since !== requested,
        viewers: Math.max(this.deps.viewers?.(matchId) ?? 0, this.count(matchId)),
        serverTime: Date.now(),
      } satisfies ServerMessage),
    );

    if (since === null) return;
    try {
      let cursor = since;
      for (;;) {
        const page = await this.deps.ballsSince(matchId, cursor, REPLAY_PAGE);
        for (const b of page) this.send(client, JSON.stringify({ type: 'ball', ...b }));
        if (page.length) cursor = page[page.length - 1].seq;
        if (page.length < REPLAY_PAGE || ws.readyState !== WebSocket.OPEN) break;
      }
      client.lastSeq = cursor;
      // Flush whatever arrived live during the replay, skipping balls the replay already covered.
      for (const { raw, msg } of client.queue) this.deliver(client, raw, msg);
      client.queue = [];
      client.replaying = false;
      this.send(client, JSON.stringify({ type: 'replay_done', matchId, lastSeq: client.lastSeq } satisfies ServerMessage));
    } catch (e) {
      this.deps.log.warn({ err: (e as Error).message }, 'replay failed');
      ws.close(1011, 'replay failed');
    }
  }

  private broadcast(matchId: string, raw: string, msg: ServerMessage) {
    const room = this.rooms.get(matchId);
    if (!room) return;
    for (const c of room) {
      if (c.replaying) c.queue.push({ raw, msg });
      else this.deliver(c, raw, msg);
    }
  }

  private deliver(c: Client, raw: string, msg: ServerMessage) {
    if (msg.type === 'ball') {
      if (msg.seq <= c.lastSeq) return; // already sent (replay overlap)
      c.lastSeq = msg.seq;
    }
    this.send(c, raw);
  }

  private send(c: Client, raw: string) {
    if (c.ws.readyState !== WebSocket.OPEN) return;
    if (c.ws.bufferedAmount > MAX_BUFFERED) {
      c.ws.terminate();
      return;
    }
    c.ws.send(raw);
  }

  count(matchId?: string): number {
    if (matchId) return this.rooms.get(matchId)?.size ?? 0;
    let n = 0;
    for (const r of this.rooms.values()) n += r.size;
    return n;
  }

  private async publishPresence() {
    try {
      for (const [matchId, room] of this.rooms) await this.deps.bus.setPresence(this.deps.instanceId, matchId, room.size);
    } catch {
      /* best effort */
    }
  }

  async close() {
    clearInterval(this.heartbeat);
    clearInterval(this.presenceTimer);
    for (const room of this.rooms.values()) for (const c of room) c.ws.terminate();
    this.rooms.clear();
    this.wss.close();
  }
}
