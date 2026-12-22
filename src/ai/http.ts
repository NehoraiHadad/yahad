import { isIP } from 'node:net';
export { recognizeKey } from './key.js';
import { ANSWER_SCHEMA } from './prompt.js';
import { AI_LIMITS, AiFailure, type AiPrompt, type AiReason, type AiSecret, type ApiId } from './types.js';

const BASE: Record<Exclude<ApiId, 'custom'>, string> = {
  anthropic: 'https://api.anthropic.com/v1',
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta/openai',
};
export const OLLAMA_URL = 'http://127.0.0.1:11434/v1';

/** Does this address stay inside the home? Names other than localhost and *.local are not trusted to. */
export function isHomeHost(hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.local')) return true;
  if (isIP(host) === 4) return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  return isIP(host) === 6 && (host === '::1' || /^f[cd]/.test(host));
}
/** An address a parent typed: https anywhere, plain http only inside the home. */
export function parseBaseUrl(value: string): string | null {
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isHomeHost(url.hostname))) return null;
  const path = url.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '');
  return url.origin + (path || '/v1');
}

const reasonFor = (status: number): AiReason =>
  status === 401 || status === 403 ? 'bad_key' : status === 402 || status === 429 ? 'quota' : status >= 500 ? 'offline' : 'failed';

export class HttpEngine {
  private base: string;
  private model?: string;
  constructor(private id: ApiId, private secret: AiSecret, private timeoutMs: number = AI_LIMITS.httpMs, base?: string, private stop?: AbortSignal) {
    this.base = base ?? (id === 'custom' ? secret.url ?? '' : BASE[id]);
    this.model = secret.model;
  }
  private headers(): Record<string, string> {
    const key = this.secret.key;
    if (this.id === 'anthropic') return { 'x-api-key': key ?? '', 'anthropic-version': '2023-06-01' };
    return key ? { authorization: `Bearer ${key}` } : {};
  }
  /** Resolves with parsed JSON. Nothing of a refused reply is kept: it may repeat the request. */
  private async request(path: string, body?: unknown): Promise<any> {
    let response: Response;
    const late = AbortSignal.timeout(this.timeoutMs), signal = this.stop ? AbortSignal.any([late, this.stop]) : late;
    try {
      response = await fetch(this.base + path, { method: body ? 'POST' : 'GET', redirect: 'error', signal,
        headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...this.headers() },
        body: body ? JSON.stringify(body) : undefined });
    } catch { throw new AiFailure(late.aborted ? 'timeout' : 'offline'); }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw Object.assign(new AiFailure(reasonFor(response.status)), { status: response.status });
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        // A list of every model can be large; an answer never is.
        if ((size += chunk.length) > AI_LIMITS.outputBytes * (body ? 1 : 32)) throw new AiFailure('bad_answer');
        chunks.push(chunk);
      }
    } catch (error) { throw error instanceof AiFailure ? error : new AiFailure(late.aborted ? 'timeout' : 'offline'); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new AiFailure('bad_answer'); }
  }
  /** Checks the key without a paid question, and picks the company's small current model. */
  async ready() {
    if (this.id === 'openrouter') { await this.request('/key'); this.model ??= 'openrouter/auto'; return; }
    if (this.model) return;
    const list = await this.request(this.id === 'anthropic' ? '/models?limit=100' : '/models');
    const models: { id: string; at: number }[] = (Array.isArray(list?.data) ? list.data : [])
      .filter((m: any) => typeof m?.id === 'string' && m.id.length <= 200)
      .map((m: any) => ({ id: m.id, at: Number(m.created) || Date.parse(m.created_at) || 0 }));
    this.model = pickModel(this.id, models);
    if (!this.model) throw new AiFailure('no_model');
  }
  async ask(prompt: AiPrompt): Promise<string> {
    await this.ready();
    if (this.id === 'anthropic') {
      const reply = await this.request('/messages', { model: this.model, max_tokens: 1024, system: prompt.system,
        messages: [{ role: 'user', content: prompt.user }],
        output_config: { format: { type: 'json_schema', schema: ANSWER_SCHEMA } } });
      return (Array.isArray(reply?.content) ? reply.content : []).filter((b: any) => b?.type === 'text' && typeof b.text === 'string')
        .map((b: any) => b.text).join('');
    }
    const body = { model: this.model, messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
      ...(this.id === 'openai' ? { max_completion_tokens: 2048, store: false } : { max_tokens: 2048 }),
      // Only companies that neither keep nor train on what is sent.
      ...(this.id === 'openrouter' ? { provider: { data_collection: 'deny' } } : {}) };
    const format = { response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: ANSWER_SCHEMA } } };
    let reply: any;
    try { reply = await this.request('/chat/completions', { ...body, ...format }); }
    catch (error) {
      // A server or model without structured output: ask plainly; the answer is checked anyway.
      if ((error as { status?: number }).status !== 400) throw error;
      reply = await this.request('/chat/completions', body);
    }
    const text = reply?.choices?.[0]?.message?.content;
    return typeof text === 'string' ? text : '';
  }
}

/** Families are told apart by name so that a new release is picked up without an update. */
export function pickModel(id: ApiId, models: { id: string; at: number }[]): string | undefined {
  const wanted: RegExp[] = {
    anthropic: [/haiku/, /sonnet/],
    openai: [/^gpt-[\d.]+-(luna|mini)$/, /^gpt-[\d.]+$/],
    google: [/gemini-[\d.]+-flash-lite$/, /gemini-[\d.]+-flash$/],
    openrouter: [], custom: [/^(?!.*(embed|whisper|tts|rerank|ocr)).*$/i],
  }[id];
  for (const pattern of wanted) {
    const found = models.filter(m => pattern.test(m.id));
    // A home server lists the model used last first; keep its order.
    if (id === 'custom') { if (found[0]) return found[0].id; continue; }
    found.sort((a, b) => b.at - a.at || b.id.localeCompare(a.id, 'en', { numeric: true }));
    if (found[0]) return found[0].id;
  }
}

/** Is Ollama running on this computer? Asked on the computer itself only. */
export async function findOllama(url = OLLAMA_URL): Promise<boolean> {
  try {
    await new HttpEngine('custom', { url }, 1500).ready();
    return true;
  } catch (error) { return error instanceof AiFailure && error.reason === 'no_model'; }
}
