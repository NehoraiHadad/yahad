import { existsSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { AppError } from '../service.js';
import { RateWindows, type RouteContext } from '../route-context.js';
import { OLLAMA_URL, isHomeHost, parseBaseUrl, recognizeKey } from './http.js';
import type { AiConnections } from './service.js';
import { API_IDS, CLI_IDS, isCli, type CliId } from './types.js';

const keySchema = z.string().trim().min(8).max(500).regex(/^[\x21-\x7e]+$/);
const connectSchema = z.object({
  provider: z.enum([...API_IDS, ...CLI_IDS, 'ollama']),
  key: keySchema.optional(), url: z.string().max(300).optional(), model: z.string().trim().min(1).max(200).optional(),
  /** The parent read what is sent, and to whom, for this provider. */
  agreed: z.literal(true),
}).strict();

/** What the person who installed Yahad types once, on that computer, to sign a program in
 * for Yahad alone. The sign-in itself is the company's own; Yahad never handles it. */
export function signInCommand(id: CliId, dir: string): string | undefined {
  if (id === 'codex') return; // Signs in from the screen.
  const quote = (value: string) => /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
  const own = existsSync(homedir());
  if (id === 'claude' && own) return 'claude auth login';
  const set: Record<string, string> = id === 'claude' ? { HOME: join(dir, 'home'), CLAUDE_CONFIG_DIR: join(dir, 'claude') }
    : { HOME: join(dir, 'home'), XDG_CONFIG_HOME: join(dir, 'opencode/config'), XDG_DATA_HOME: join(dir, 'opencode/data') };
  return [...(own ? [] : ['sudo', '-u', userInfo().username]), 'env', ...Object.entries(set).map(([k, v]) => `${k}=${quote(v)}`), id, 'auth', 'login'].join(' ');
}

/** Parent only. A child gets the usual refusal, and nothing in `/api/me` mentions this. */
export function registerAiRoutes(ctx: RouteContext, ai: AiConnections) {
  const { app } = ctx;
  const tries = new RateWindows([[10, 60_000]], 'AI_WAIT');
  const looks = new RateWindows([[40, 60_000]], 'AI_WAIT');
  const family = (session: import('../store.js').Session) => { ctx.parent(session); return session.user.familyId; };

  app.get('/api/parent/ai', async req => ({ connection: ai.status(family(req.session)) }));

  app.get('/api/parent/ai/found', async req => {
    const f = family(req.session);
    looks.take(f);
    const { programs, ollama } = await ai.found(f);
    return { ollama, programs: programs.map(p => p.state === 'signed_out' ? { ...p, command: signInCommand(p.id, join(ctx.config.dataDir, 'ai', f, p.id)) } : p) };
  });

  app.post('/api/parent/ai/connect', async req => {
    const f = family(req.session);
    const data = connectSchema.parse(req.body);
    tries.take(f);
    if (data.key && recognizeKey(data.key) === 'subscription') throw new AppError(400, 'AI_SUBSCRIPTION_TOKEN');
    if (data.provider === 'ollama') return ai.connect(f, 'custom', { url: OLLAMA_URL });
    if (data.provider === 'custom') {
      const url = data.url && parseBaseUrl(data.url);
      if (!url) throw new AppError(400, 'AI_ADDRESS');
      if (!data.key && !isHomeHost(new URL(url).hostname)) throw new AppError(400, 'AI_KEY_NEEDED');
      return ai.connect(f, 'custom', { url, key: data.key, model: data.model });
    }
    if (isCli(data.provider)) return ai.connect(f, data.provider, {});
    if (!data.key) throw new AppError(400, 'AI_KEY_NEEDED');
    return ai.connect(f, data.provider, { key: data.key });
  });

  app.post('/api/parent/ai/test', async req => { const f = family(req.session); tries.take(f); return ai.test(f); });

  app.post('/api/parent/ai/sign-in', async req => {
    const f = family(req.session);
    z.object({ provider: z.literal('codex') }).strict().parse(req.body);
    tries.take(f);
    return ai.signIn(f);
  });

  app.delete('/api/parent/ai', async req => {
    const f = family(req.session);
    await ai.disconnect(f);
    return { connection: null };
  });
}
