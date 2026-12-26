import type { FastifyBaseLogger } from 'fastify';
import type { Llm } from './ai/llm.js';
import type { Users } from './auth/users.js';
import type { Chat } from './chat/service.js';
import type { Config } from './config.js';
import type { Db } from './db/pool.js';
import type { Leader } from './leader.js';
import type { LiveMatch } from './match/live.js';
import type { MatchStore } from './match/store.js';
import type { Predictions } from './predictions/service.js';
import type { Bus } from './realtime/bus.js';
import type { Hub } from './realtime/hub.js';
import type { SimRunner } from './sim/runner.js';
import type { Summaries, SummaryUpgrader } from './ai/summaries.js';
import type { Push } from './push/service.js';

export interface Ctx {
  config: Config;
  db: Db;
  log: FastifyBaseLogger;
  users: Users;
  store: MatchStore;
  bus: Bus;
  hub: Hub;
  llm: Llm;
  predictions: Predictions;
  chat: Chat;
  summaries: Summaries;
  summaryUpgrader: SummaryUpgrader;
  push: Push;
  matches: Map<string, LiveMatch>;
  runners: Map<string, SimRunner>;
  leader: Leader | null;
}
