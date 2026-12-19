import type { Config } from '../config.js';
import { z } from 'zod';
import { fetchGroupPhoto } from '../group-photos.js';
import { MediaUnavailable } from './media-failure.js';
import { declaredSize, envelope, incoming, providerId, type Envelope } from './waha-message.js';

export type WahaConfig = NonNullable<Config['waha']>;
/** Quick control calls: status, catalog, lookups, edits, text sends. */
export const controlTimeout = 8000;
/** WAHA answers `downloadMedia=true` only after fetching the file from WhatsApp
 * (its own GOWS deadline is ten minutes); reading the saved copy is local. */
export const mediaDownloadTimeout = 180_000;
/** A media send uploads to WhatsApp before WAHA answers: allow a slow uplink. */
export function sendTimeout(bytes = 0) {
  return Math.min(600_000, 20_000 + Math.ceil(bytes / 65_536) * 1000);
}
/** gRPC NOT_FOUND, flagged by WAHA as not worth retrying (MediaManager.withRetry). */
const grpcNotFound = 5;
/** A non-success answer from WAHA, with its HTTP status only (never the body). */
export class WahaHttpError extends Error {
  constructor(readonly status: number) { super('WAHA HTTP ' + status); this.name = 'WahaHttpError'; }
}
const mediaError = z.object({ code: z.number().optional(), nonRetriable: z.boolean().optional() }).passthrough();
export class WahaApi {
  constructor(private config: WahaConfig) {}
  private async request(path: string, method: string, body?: unknown, timeout = controlTimeout) {
    return fetch(this.config.url + '/api/' + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
      headers: {
        'X-Api-Key': this.config.apiKey,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  /** Never retried: a timed-out POST may still have reached the provider. */
  async json(path: string, method = 'GET', body?: unknown, timeout = controlTimeout): Promise<unknown> {
    const response = await this.request(path, method, body, timeout);
    if (response.status === 404 && path === 'sessions/default' && method === 'GET') return null;
    if (!response.ok) throw new WahaHttpError(response.status);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }
  async verifyVersion() {
    const info = await this.json('server/version') as { engine?: string; version?: string } | null;
    if (info?.engine !== 'GOWS' || info.version !== '2026.11.1') throw new Error('Unsupported WAHA version');
  }
  messages(group: string) {
    return 'default/chats/' + encodeURIComponent(providerId(group)) + '/messages';
  }
  /** The provider's own copy of one message: proves its author and supplies its full ID. */
  async message(group: string, id: string) {
    const path = this.messages(group) + '/' + encodeURIComponent('false_' + providerId(group) + '_' + id);
    const row = envelope.parse(await this.json(path + '?downloadMedia=false'));
    const found = incoming(row);
    if (found?.id !== id || found.groupId !== group) throw new Error('Original message unavailable');
    return row;
  }
  async participants(group: string) {
    const rows = z.array(z.object({ id: z.string(), pn: z.string().nullish() }))
      .parse(await this.json('default/groups/' + encodeURIComponent(group) + '/participants/v2'));
    return rows.map((p) => ({ id: p.id, phoneNumber: p.pn ?? undefined }));
  }
  async picture(chat: string) {
    // WAHA keeps even a failed lookup for a day; the app has its own short cache.
    const path = 'default/chats/' + encodeURIComponent(providerId(chat)) + '/picture?refresh=true';
    const { url } = z.object({ url: z.string().nullish() }).parse(await this.json(path));
    return url ? fetchGroupPhoto(url) : undefined;
  }
  async media(row: Envelope, max: number) {
    // The sender declares the size; refuse before WAHA fetches a file we could not keep.
    const declared = declaredSize(row);
    if (declared !== undefined && declared > max) throw new MediaUnavailable('too-large');
    const path = this.messages(row.from) + '/' + encodeURIComponent(row.id) + '?downloadMedia=true';
    const full = envelope.parse(await this.json(path, 'GET', undefined, mediaDownloadTimeout));
    const msg = incoming(full);
    if (!msg || msg.restricted || full.id !== row.id || full.from !== row.from) throw new Error('Media unavailable');
    if (!full.media?.url) {
      // Only a definitive NOT_FOUND from the engine proves the file is gone for good.
      const error = mediaError.safeParse(full.media?.error);
      if (error.success && error.data.nonRetriable === true && error.data.code === grpcNotFound)
        throw new MediaUnavailable('gone');
      throw new Error('Media unavailable');
    }
    // Only fetch the local file for this message, never the URL supplied by an event.
    const file = new URL(full.media.url).pathname;
    if (
      !/^\/api\/files\/default\/[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(file) ||
      !file.startsWith('/api/files/default/' + msg.id + '.')
    )
      throw new Error('Unexpected media path');
    const response = await this.request(file.slice(5), 'GET', undefined, mediaDownloadTimeout);
    if (!response.ok || !response.body) throw new Error('Media unavailable');
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      size += chunk.byteLength;
      if (size > max) {
        await reader.cancel();
        throw new MediaUnavailable('too-large');
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
}
