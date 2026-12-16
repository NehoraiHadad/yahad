import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { SendNotSubmittedError } from '../send-outcome.js';
import { conversationKind } from '../conversation-id.js';
import type { Connector, ConnectorHooks, ConnectionState, Outgoing, StoredMessage } from './types.js';
import { WahaApi, type WahaConfig } from './waha-api.js';
import { envelope, incoming, providerId, type Envelope } from './waha-message.js';

const session = z.object({
  status: z.string(),
  config: z.object({ metadata: z.object({ yahad: z.string().optional() }).nullish() }).nullish(),
  me: z.object({ id: z.string() }).nullish(),
});
const group = z.object({
  JID: z.string().refine((id) => conversationKind(id) === 'group'),
  Name: z.string(),
});
const endpoints = {
  text: 'sendText',
  document: 'sendFile',
  image: 'sendImage',
  audio: 'sendVoice',
  video: 'sendVideo',
  sticker: 'sendSticker',
};
const sessionPath = 'sessions/default';

function startSession(api: WahaApi, config: WahaConfig, binding: string) {
  return api.json('sessions', 'POST', {
    name: 'default',
    start: true,
    config: {
      metadata: { yahad: binding },
      webhooks:
        config.callback && config.hookKey
          ? [
              {
                url: config.callback,
                events: ['message.any', 'session.status'],
                customHeaders: [{ name: 'X-Yahad-Hook', value: config.hookKey }],
              },
            ]
          : [],
    },
  });
}

async function loadCatalog(api: WahaApi, knownGroups: () => string[]) {
  // Reconciliation deletes groups absent from the catalog. Re-fetch from
  // WhatsApp before treating a cache miss as loss of membership.
  const load = async () => z.array(group).parse(await api.json('default/groups?exclude=participants'));
  let list = await load();
  const ids = new Set(list.map((x) => x.JID));
  if (knownGroups().some((id) => !ids.has(id))) {
    await api.json('default/groups/refresh', 'POST');
    list = await load();
    if (!list.length) throw new Error('Empty WAHA catalog after refresh');
  }
  return list.map(({ JID, Name }) => ({ id: JID, title: Name }));
}

// Staging never subscribes, ingests messages or reconciles the family's catalog.
export async function stageWaha(config: WahaConfig, binding: string, phone: string, cancel: boolean, knownGroups: () => string[]) {
  const api = new WahaApi(config);
  await api.verifyVersion();
  const raw = await api.json(sessionPath);
  if (raw === null) {
    if (!cancel) await startSession(api, config, binding);
    return {};
  }
  const current = session.parse(raw);
  if (current.config?.metadata?.yahad !== binding) throw new Error('Unowned session');
  if (cancel) {
    await api.json(sessionPath, 'DELETE');
    return {};
  }
  if (current.status === 'SCAN_QR_CODE') {
    const qr = z.object({ value: z.string().min(1).max(2048) })
      .parse(await api.json('default/auth/qr?format=raw'));
    return { qr: qr.value };
  }
  if (current.status === 'FAILED' || current.status === 'STOPPED') throw new Error('Pairing interrupted');
  if (current.status !== 'WORKING' || !current.me?.id) return {};
  const account = current.me.id;
  if (account !== phone + '@c.us' && account !== phone + '@s.whatsapp.net')
    return { mismatch: true };
  await loadCatalog(api, knownGroups);
  const verified = session.parse(await api.json(sessionPath));
  if (verified.config?.metadata?.yahad !== binding || verified.status !== 'WORKING' || verified.me?.id !== account)
    throw new Error('Pairing changed');
  return { account };
}

export class WahaConnector implements Connector {
  readonly capabilities = {
    reply: true,
    reactions: false,
    image: true,
    video: true,
    document: true,
    sticker: true,
    audio: true,
    edit: false,
    delete: false,
    typing: false,
    read: false,
    receipts: false,
    historyRequest: true,
    storedHistory: true,
    providerPreviews: true,
    editWindowMs: 0,
    polls: { identify: true, display: true, create: false, vote: false, results: false },
  };
  private api: WahaApi;
  private stopped = false;
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private again = false;
  private binding = '';
  private state: ConnectionState = 'idle';
  private nextCatalog = 0;
  private verified = false;
  private events?: WebSocket;
  constructor(
    private hooks: ConnectorHooks,
    private config: WahaConfig,
    private knownGroups: () => string[],
  ) {
    this.api = new WahaApi(config);
  }
  private transition(state: ConnectionState, qr?: string) {
    if (this.stopped || (!qr && this.state === state)) return;
    this.state = state;
    this.hooks.state(state, qr);
  }
  async start() {
    this.binding = this.hooks.authGet('waha:binding') || randomUUID();
    this.hooks.authSet('waha:binding', this.binding);
    this.transition('connecting');
    await this.tick();
  }
  wake() {
    if (this.stopped || this.again) return;
    if (this.running) this.again = true;
    else {
      this.again = true;
      this.schedule(100);
    }
  }
  private schedule(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(), ms);
    this.timer.unref();
  }
  async retryPairing() {
    await this.running;
    if (this.stopped || this.state !== 'conflict') return;
    clearTimeout(this.timer);
    await this.tick(true);
  }
  private tick(retryPairing = false) {
    this.again = false;
    this.running = this.refresh(retryPairing)
      .catch((error) => {
        if (this.stopped) return;
        this.verified = false;
        this.transition('reconnecting');
        this.hooks.connectFailed?.(error);
      })
      .finally(() => {
        this.running = undefined;
        if (!this.stopped) this.schedule(this.again ? 100 : this.state === 'connected' ? 10000 : 2500);
      });
    return this.running;
  }
  // The local socket needs no inbound route through Docker. Event bodies
  // are never trusted for ingestion. REST also covers missed notifications.
  private subscribe() {
    if (this.config.callback || this.events || this.stopped) return;
    const url = new URL('/ws', this.config.url);
    url.protocol = 'ws:';
    url.searchParams.set('session', 'default');
    url.searchParams.set('events', 'message.any,session.status');
    url.searchParams.set('x-api-key', this.config.apiKey);
    const events = new WebSocket(url);
    this.events = events;
    events.onmessage = () => this.wake();
    events.onclose = () => {
      if (this.events === events) this.events = undefined;
    };
    events.onerror = () => events.close();
  }
  private async refresh(retryPairing: boolean) {
    if (!this.verified) {
      await this.api.verifyVersion();
      this.verified = true;
    }
    const info = await this.api.json(sessionPath);
    if (this.stopped) return;
    if (info === null) {
      if (this.hooks.authGet('waha:account')) return this.transition('conflict');
      await startSession(this.api, this.config, this.binding);
      return;
    }
    const current = session.parse(info);
    if (current.config?.metadata?.yahad !== this.binding) return this.transition('conflict');
    this.subscribe();
    const account = this.hooks.authGet('waha:account');
    if (current.status === 'STOPPED') {
      this.transition('reconnecting');
      await this.api.json(sessionPath + '/start', 'POST');
      return;
    }
    if (current.status === 'SCAN_QR_CODE') {
      if (account) return this.transition('conflict');
      const qr = z
        .object({ value: z.string().min(1) })
        .parse(await this.api.json('default/auth/qr?format=raw'));
      return this.transition('qr', qr.value);
    }
    if (current.status === 'FAILED') {
      if (!retryPairing || account || current.me) return this.transition('conflict');
      this.transition('connecting');
      await this.api.json(sessionPath + '/restart', 'POST');
      return;
    }
    if (current.status !== 'WORKING' || !current.me?.id) return this.transition('reconnecting');
    if (account && current.me.id !== account) return this.transition('conflict');
    if (!account) this.hooks.authSet('waha:account', current.me.id);
    if (this.state !== 'connected' || Date.now() >= this.nextCatalog) {
      const groups = await this.loadGroups();
      if (this.stopped) return;
      this.hooks.discoverGroups?.(groups);
      this.nextCatalog = Date.now() + 60000;
    }
    this.transition('connected');
    await this.catchUp();
  }
  async groups() {
    if (this.stopped || this.state !== 'connected') throw new Error('WAHA not connected');
    return this.loadGroups();
  }
  private async loadGroups() {
    return loadCatalog(this.api, this.knownGroups);
  }
  private async admit(row: Envelope, history = false) {
    const msg = incoming(row);
    if (!msg || this.stopped) return;
    const g = msg.groupId;
    if (conversationKind(g) === 'direct' && !this.hooks.allowed(g))
      this.hooks.discoverDirect?.([{ id: g, title: msg.fromMe ? 'שיחה פרטית' : msg.sender, kind: 'direct' }]);
    if (!this.hooks.allowed(g)) {
      this.nextCatalog = 0;
      return;
    }
    msg.guard = () => !this.stopped;
    if (history) msg.history = {};
    if (msg.mime && !msg.restricted) msg.download = () => this.api.media(row, this.hooks.maxMedia);
    await this.hooks.incoming(msg);
  }
  private async catchUp() {
    const cursor = Number(this.hooks.authGet('waha:cursor'));
    const since = cursor ? '&filter.timestamp.gte=' + Math.max(0, cursor - 60) : '';
    // First use imports one recent page. Subsequent reads overlap to tolerate
    // delayed inserts and keep a fixed upper bound while paging an outage.
    const ceiling = Math.floor(Date.now() / 1000) + 5;
    let latest = cursor || 0;
    for (let offset = 0; !this.stopped; offset += 100) {
      const path =
        this.api.messages('all') +
        '?downloadMedia=false&limit=100&offset=' +
        offset +
        '&sortOrder=' +
        (cursor ? 'asc' : 'desc') +
        since +
        '&filter.timestamp.lte=' +
        ceiling;
      const rows = z.array(z.unknown()).parse(await this.api.json(path));
      for (const value of cursor ? rows : rows.reverse()) {
        const parsed = envelope.safeParse(value);
        if (!parsed.success) {
          this.hooks.connectFailed?.(new Error('Invalid WAHA message'));
          continue;
        }
        const row = parsed.data;
        if (this.stopped) return;
        await this.admit(row);
        latest = Math.max(latest, Math.min(row.timestamp, ceiling));
      }
      if (!cursor || rows.length < 100) break;
    }
    if (latest && !this.stopped) this.hooks.authSet('waha:cursor', String(latest));
  }
  async history(g: string, oldest?: StoredMessage) {
    const token = this.hooks.retentionToken?.(g);
    const before = oldest ? '&filter.timestamp.lte=' + (Math.floor(oldest.time / 1000) - 1) : '';
    const rows = z
      .array(envelope)
      .parse(await this.api.json(this.api.messages(g) + '?downloadMedia=false&limit=50' + before));
    for (const row of rows.reverse()) {
      if (!token || this.stopped || this.hooks.retentionToken?.(g) !== token)
        throw new Error('History expired');
      if (incoming(row)?.groupId !== g) throw new Error('Unexpected chat in history');
      await this.admit(row, true);
    }
    return { processed: rows.length };
  }
  async send(m: Outgoing) {
    if (this.stopped || this.state !== 'connected' || m.kind === 'unsupported')
      throw new SendNotSubmittedError(new Error('Unavailable'));
    const chatId = providerId(m.groupId);
    const data = m.bytes
      ? {
          caption: m.text,
          file: { data: m.bytes.toString('base64'), mimetype: m.mime, filename: m.filename },
        }
      : { text: m.text };
    m.beforeSend?.();
    const ack = z.object({ id: z.string() }).parse(
      await this.api.json(endpoints[m.kind], 'POST', {
        session: 'default',
        chatId,
        id: m.id,
        reply_to: m.reply?.id,
        linkPreview: false,
        ...data,
      }),
    );
    const [mine, chat, id] = ack.id.split('_');
    if (mine !== 'true' || chat !== chatId || id !== m.id) throw new Error('Unmatched acknowledgement');
    return {
      id,
      groupId: m.groupId,
      sender: 'אני',
      fromMe: true,
      time: Date.now(),
      kind: m.kind,
      text: m.text,
      status: 'sent' as const,
    };
  }
  async stop(logout = false) {
    this.stopped = true;
    this.events?.close();
    clearTimeout(this.timer);
    await this.running;
    if (!logout) return;
    const current = session.parse(await this.api.json(sessionPath));
    if (current.config?.metadata?.yahad !== this.binding) return { remoteRevoked: false };
    await this.api.json(sessionPath, 'DELETE');
    // A successful local DELETE does not establish removal on the phone.
    return { remoteRevoked: false, unlinkRequested: true };
  }
  async react() {
    throw new Error('Unsupported');
  }
  async edit() {
    throw new Error('Unsupported');
  }
  async delete() {
    throw new Error('Unsupported');
  }
  async presence() {
    throw new Error('Unsupported');
  }
  async read() {
    throw new Error('Unsupported');
  }
}
