import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import type { ServerMessage } from '@krik/shared';

/** Commands for the simulator; they travel on the bus so any instance can accept an admin request. */
export interface ControlCommand {
  matchId: string;
  action: 'step' | 'pause' | 'resume' | 'speed' | 'reset';
  intervalMs?: number;
  ball?: Record<string, unknown>;
  from: string;
}

export type MessageHandler = (matchId: string, raw: string, msg: ServerMessage) => void;
export type ControlHandler = (cmd: ControlCommand) => void;

/**
 * Fan-out backbone. Every instance subscribes; whatever is published reaches every instance
 * (including the publisher), and each instance forwards it to its own WebSocket clients.
 */
export interface Bus {
  readonly kind: 'local' | 'redis';
  publish(matchId: string, msg: ServerMessage): Promise<void>;
  onMessage(h: MessageHandler): void;
  publishControl(cmd: ControlCommand): Promise<void>;
  onControl(h: ControlHandler): void;
  /** Shared key/value used for cross-instance presence counts. */
  setPresence(instance: string, matchId: string, count: number): Promise<void>;
  totalPresence(matchId: string): Promise<number>;
  close(): Promise<void>;
}

export class LocalBus implements Bus {
  readonly kind = 'local' as const;
  private ee = new EventEmitter();
  private presence = new Map<string, number>();
  constructor() {
    this.ee.setMaxListeners(0);
  }
  async publish(matchId: string, msg: ServerMessage) {
    const raw = JSON.stringify(msg);
    this.ee.emit('m', matchId, raw, msg);
  }
  onMessage(h: MessageHandler) {
    this.ee.on('m', h);
  }
  async publishControl(cmd: ControlCommand) {
    this.ee.emit('c', cmd);
  }
  onControl(h: ControlHandler) {
    this.ee.on('c', h);
  }
  async setPresence(instance: string, matchId: string, count: number) {
    this.presence.set(`${matchId}:${instance}`, count);
  }
  async totalPresence(matchId: string) {
    let n = 0;
    for (const [k, v] of this.presence) if (k.startsWith(`${matchId}:`)) n += v;
    return n;
  }
  async close() {
    this.ee.removeAllListeners();
  }
}

const MSG_PREFIX = 'krik:m:';
const CONTROL = 'krik:control';

export class RedisBus implements Bus {
  readonly kind = 'redis' as const;
  private pub: Redis;
  private sub: Redis;
  private handlers: MessageHandler[] = [];
  private controlHandlers: ControlHandler[] = [];

  constructor(url: string) {
    this.pub = new Redis(url, { maxRetriesPerRequest: 2, enableAutoPipelining: true });
    this.sub = new Redis(url, { maxRetriesPerRequest: null });
    this.sub.on('pmessage', (_p, channel, raw) => {
      const matchId = channel.slice(MSG_PREFIX.length);
      let msg: ServerMessage;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      for (const h of this.handlers) h(matchId, raw, msg);
    });
    this.sub.on('message', (channel, raw) => {
      if (channel !== CONTROL) return;
      try {
        const cmd = JSON.parse(raw) as ControlCommand;
        for (const h of this.controlHandlers) h(cmd);
      } catch {
        /* ignore malformed */
      }
    });
  }

  async init() {
    await this.sub.psubscribe(`${MSG_PREFIX}*`);
    await this.sub.subscribe(CONTROL);
  }

  /** The Redis client for other shared state (rate limits). */
  get client(): Redis {
    return this.pub;
  }

  async publish(matchId: string, msg: ServerMessage) {
    await this.pub.publish(MSG_PREFIX + matchId, JSON.stringify(msg));
  }
  onMessage(h: MessageHandler) {
    this.handlers.push(h);
  }
  async publishControl(cmd: ControlCommand) {
    await this.pub.publish(CONTROL, JSON.stringify(cmd));
  }
  onControl(h: ControlHandler) {
    this.controlHandlers.push(h);
  }
  async setPresence(instance: string, matchId: string, count: number) {
    const key = `krik:presence:${matchId}`;
    await this.pub.multi().hset(key, instance, `${count}:${Date.now()}`).expire(key, 60).exec();
  }
  async totalPresence(matchId: string) {
    const all = await this.pub.hgetall(`krik:presence:${matchId}`);
    const now = Date.now();
    let n = 0;
    for (const v of Object.values(all)) {
      const [c, t] = v.split(':').map(Number);
      if (now - t < 30_000) n += c;
    }
    return n;
  }
  async close() {
    this.sub.disconnect();
    this.pub.disconnect();
  }
}
