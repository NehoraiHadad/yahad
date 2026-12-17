import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from './config.js';
import type { ChatService } from './service.js';
import type { Session, Store } from './store.js';
import { AppError } from './service.js';

/** What route modules share with server.ts: the same stores and the same checks. */
export interface RouteContext {
  app: FastifyInstance;
  config: Config;
  store: Store;
  service: ChatService;
  /** 403 PARENT_ONLY unless a parent. */
  parent(s: Session): void;
  /** Usage gate and chat access, as every /api/groups route applies them. */
  group(s: Session, g: string): void;
  /** The signed-in account's own password, under the shared guessing budget:
   * 429 LOGIN_WAIT or 403 WRONG_PASSWORD. */
  confirmPassword(req: FastifyRequest, password: string): Promise<void>;
  /** Forget the guessing budget of an account that no longer exists. */
  forgetCredentials(familyId: string, userId: string): void;
}

/** In-memory sliding windows per key: `limits` are [count, windowMs] pairs. Bounded. */
export class RateWindows {
  private hits = new Map<string, number[]>();
  constructor(private limits: readonly (readonly [number, number])[], private code: string, private maxKeys = 4096) {}
  take(key: string, now = Date.now()) {
    const longest = Math.max(...this.limits.map(([, ms]) => ms));
    const times = (this.hits.get(key) ?? []).filter(t => t > now - longest);
    if (this.limits.some(([count, ms]) => times.filter(t => t > now - ms).length >= count)) {
      this.hits.set(key, times);
      throw new AppError(429, this.code);
    }
    if (!this.hits.has(key) && this.hits.size >= this.maxKeys) this.prune(now, longest);
    times.push(now);
    this.hits.set(key, times);
  }
  private prune(now: number, longest: number) {
    for (const [key, times] of this.hits) if (!times.some(t => t > now - longest)) this.hits.delete(key);
    if (this.hits.size >= this.maxKeys) this.hits.clear();
  }
}
