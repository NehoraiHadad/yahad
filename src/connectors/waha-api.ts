import type { Config } from '../config.js';
import { z } from 'zod';
import { fetchGroupPhoto } from '../group-photos.js';
import { envelope, incoming, providerId, type Envelope } from './waha-message.js';

export type WahaConfig = NonNullable<Config['waha']>;
export class WahaApi {
  constructor(private config: WahaConfig) {}
  private async request(path: string, method: string, body?: unknown) {
    return fetch(this.config.url + '/api/' + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        'X-Api-Key': this.config.apiKey,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  async json(path: string, method = 'GET', body?: unknown): Promise<unknown> {
    const response = await this.request(path, method, body);
    if (response.status === 404 && path === 'sessions/default' && method === 'GET') return null;
    if (!response.ok) throw new Error('WAHA HTTP ' + response.status);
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
    const path = this.messages(row.from) + '/' + encodeURIComponent(row.id) + '?downloadMedia=true';
    const full = envelope.parse(await this.json(path));
    const msg = incoming(full);
    if (!msg || msg.restricted || full.id !== row.id || full.from !== row.from || !full.media?.url)
      throw new Error('Media unavailable');
    // Only fetch the local file for this message, never the URL supplied by an event.
    const file = new URL(full.media.url).pathname;
    if (
      !/^\/api\/files\/default\/[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(file) ||
      !file.startsWith('/api/files/default/' + msg.id + '.')
    )
      throw new Error('Unexpected media path');
    const response = await this.request(file.slice(5), 'GET');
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
        throw new Error('Media too large');
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
}
