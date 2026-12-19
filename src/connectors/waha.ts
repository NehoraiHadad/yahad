import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ProviderRefusedError, SendNotSubmittedError } from '../send-outcome.js';
import { conversationKind } from '../conversation-id.js';
import type { ChatMember, Connector, ConnectorHooks, ConnectionState, Incoming, Outgoing, StoredMessage } from './types.js';
import { WahaApi, WahaHttpError, sendTimeout, type WahaConfig } from './waha-api.js';
import { WahaDirectory } from './waha-directory.js';
import { applyRecipientReceipt, groupReceiptStatus, initialRecipients, recipientOf } from './group-receipts.js';
import { bareId, changeEvents, chatPresence, displayName, envelope, incoming, localId, mentionedIds, messageChange, messageReceipt, pollVote, pollVoteEvents, presenceEvents, providerId, receiptEvents, resolveMentions, sameAuthor, wireMentions, type Envelope } from './waha-message.js';
import { readOnlyKind } from '../rich-content.js';
import { ownVoteTime } from '../polls/provider.js';

const session = z.object({
  status: z.string(),
  config: z.object({
    metadata: z.object({ yahad: z.string().optional() }).nullish(),
    webhooks: z.array(z.object({ url: z.string().nullish(), events: z.array(z.string()).nullish() })).nullish(),
  }).nullish(),
  me: z.object({ id: z.string(), lid: z.string().nullish() }).nullish(),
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
  poll: 'sendPoll',
};
const sessionPath = 'sessions/default';
type Change = NonNullable<ReturnType<typeof messageChange>>;
type MessageReceipt = NonNullable<ReturnType<typeof messageReceipt>>;
type PollVote = NonNullable<ReturnType<typeof pollVote>>;
const eventNames: string[] = ['message.any', 'session.status', ...changeEvents, ...receiptEvents, ...presenceEvents, ...pollVoteEvents];

/** The whole session config Yahad owns: WAHA replaces it as one piece on update. */
function sessionConfig(config: WahaConfig, binding: string) {
  return {
    metadata: { yahad: binding },
    webhooks:
      config.callback && config.hookKey
        ? [
            {
              url: config.callback,
              events: eventNames,
              customHeaders: [{ name: 'X-Yahad-Hook', value: config.hookKey }],
            },
          ]
        : [],
  };
}
function startSession(api: WahaApi, config: WahaConfig, binding: string) {
  return api.json('sessions', 'POST', { name: 'default', start: true, config: sessionConfig(config, binding) });
}
/** A webhook's event list is fixed when the session is created. A session from an older
 * release lacks newer events (such as presence.update) until its config is updated. */
function webhookCurrent(config: WahaConfig, current: z.infer<typeof session>) {
  if (!config.callback || !config.hookKey) return true;
  const hooks = current.config?.webhooks ?? [];
  const events = new Set(hooks[0]?.events ?? []);
  return hooks.length === 1 && hooks[0].url === config.callback &&
    events.size === eventNames.length && eventNames.every((name) => events.has(name));
}
/** WhatsApp lets a chat presence lapse after about 10 s (Baileys README, "Update Presence");
 * a typist who never sent "paused" stops counting after that. */
const presenceExpiresMs = 10_000;
/** The first wait before a session config update is tried again, and the longest. */
const webhookRetryMs = 30_000, webhookRetryMaxMs = 3_600_000;
/** Visible messages lie close together; a span wider than this many pages is not read further. */
const readPages = 5;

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

/** Longer than linking needs to show a code or connect. */
const unlinkedStartLimit = 45_000;
type QueuedChange = { kind: 'deletion' | 'edit' | 'reaction' | 'vote' | 'receipt'; apply: () => Promise<boolean>; attempts: number };
export class WahaConnector implements Connector {
  readonly capabilities = {
    reply: true,
    reactions: true,
    image: true,
    video: true,
    document: true,
    sticker: true,
    audio: true,
    edit: true,
    delete: true,
    typing: true,
    read: true,
    receipts: true,
    historyRequest: true,
    storedHistory: true,
    providerPreviews: true,
    mentions: true,
    forward: true,
    editWindowMs: 15 * 60_000,
    // GOWS decrypts votes and names their options. Results stay partial: a vote cast
    // while Yahad was not listening is never delivered again (votes are not in REST).
    polls: { identify: true, display: true, observedResults: true, create: true, vote: true, results: false },
  };
  private api: WahaApi;
  private stopped = false;
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private again = false;
  /** Held until an account check succeeds: REST cannot supply a missed deletion later. */
  private changes: QueuedChange[] = [];
  private self: (string | undefined)[] = [];
  private participantCache = new Map<string, { at: number; participants: Awaited<ReturnType<WahaApi['participants']>> }>();
  private binding = '';
  private state: ConnectionState = 'idle';
  private nextCatalog = 0;
  /** Since when a session with no linked account has been STARTING. */
  private startingSince?: number;
  private verified = false;
  private events?: WebSocket;
  private directory: WahaDirectory;
  /** Receipt patches gathered during one pass of the change queue. */
  private receipts?: Map<string, { g: string; id: string; patch: Partial<StoredMessage> }>;
  /** Per chat, who is typing and since when (participant JIDs, never sent to a client). */
  private typists = new Map<string, Map<string, number>>();
  /** Chats whose presence this WhatsApp connection has asked for. */
  private subscribed = new Set<string>();
  /** Session config updates (each restarts the WAHA session): when the next one may be tried,
   * and how many in a row have not left a current config. A failed or unkept update is tried
   * again after a doubling wait, so neither a transient error nor a WAHA that keeps another
   * event list can loop restarts, and none is given up until the process restarts. */
  private webhookRetry = { at: 0, misses: 0 };
  constructor(
    private hooks: ConnectorHooks,
    private config: WahaConfig,
    private knownGroups: () => string[],
  ) {
    this.api = new WahaApi(config);
    this.directory = new WahaDirectory(this.api, (id) => this.hooks.allowed(id));
  }
  private transition(state: ConnectionState, qr?: string) {
    if (this.stopped || (!qr && this.state === state)) return;
    if (state === 'conflict' || state === 'qr') this.changes = [];
    // A presence subscription lasts as long as the WhatsApp connection that made it.
    if (state !== 'connected') { this.subscribed.clear(); this.typists.clear(); }
    this.state = state;
    this.hooks.state(state, qr);
  }
  async start() {
    this.binding = this.hooks.authGet('waha:binding') || randomUUID();
    this.hooks.authSet('waha:binding', this.binding);
    this.transition('connecting');
    await this.tick();
  }
  wake(event?: unknown) {
    if (this.stopped) return;
    // Typing is passed on as it comes; it needs no pull.
    if ((event as { event?: unknown } | undefined)?.event === 'presence.update') {
      const presence = chatPresence(event);
      if (presence) this.applyPresence(presence);
      return;
    }
    const change = messageChange(event), receipt = messageReceipt(event), vote = pollVote(event);
    // Most receipts concern chats that were never granted, or our own reading.
    if (!receipt && receiptEvents.some((name) => name === (event as { event?: unknown } | undefined)?.event)) return;
    if (receipt && !receipt.chats.some((g) => this.hooks.allowed(g))) return;
    if (change?.message.deleted && this.stored(change.message)) {
      // The very message it names is here, so this needs neither the provider nor an account
      // check. At once, so neither an outage nor a full queue can lose it: nothing would announce
      // it again. One whose original has not arrived waits for the account check like the rest.
      void this.applyChange(change).catch(() => this.hold({ kind: 'deletion', apply: () => this.applyChange(change), attempts: 0 }));
    } else if (vote && this.state !== 'conflict') {
      // After the page pull, so a poll that arrives together with its first vote is stored first.
      this.hold({ kind: 'vote', apply: () => this.applyVote(vote), attempts: 0 });
    } else if ((change || receipt) && this.state !== 'conflict') {
      const kind = !change ? 'receipt' : change.message.deleted ? 'deletion' : change.message.edited ? 'edit' : 'reaction';
      this.hold({ kind, apply: () => change ? this.applyChange(change) : this.applyReceipt(receipt!), attempts: 0 });
    }
    if (this.again) return;
    if (this.running) this.again = true;
    else {
      this.again = true;
      this.schedule(100);
    }
  }
  private applyPresence({ chat, updates }: NonNullable<ReturnType<typeof chatPresence>>) {
    if (this.state !== 'connected') return;
    // A private chat may be announced under the person's other identity.
    const g = conversationKind(chat) === 'direct' ? this.directory.knownAs(chat) : chat;
    if (!g || !this.hooks.allowed(g)) return;
    const self = new Set(this.self.map((id) => bareId(id && localId(id))).filter(Boolean));
    const others = updates.filter((update) => !self.has(update.participant));
    if (!others.length) return;
    const now = Date.now(), typing = this.typists.get(g) ?? new Map<string, number>();
    for (const { participant, active } of others) {
      if (active) typing.set(participant, now);
      else typing.delete(participant);
    }
    for (const [participant, since] of typing) if (now - since >= presenceExpiresMs) typing.delete(participant);
    if (typing.size) this.typists.set(g, typing);
    else this.typists.delete(g);
    this.hooks.typing(g, typing.size > 0);
  }
  private stored({ groupId, id }: { groupId: string; id: string }) {
    const g = this.directory.knownAs(groupId) ?? groupId;
    return this.hooks.allowed(g) && !!this.hooks.getMessage(g, id);
  }
  /** Queues a change for the next pass. A full queue gives up its oldest receipt first, then
   * reactions, votes, edits, and last a deletion (here only of a message that has not arrived). */
  private hold(change: QueuedChange) {
    this.changes.push(change);
    if (this.changes.length <= 1000) return;
    for (const kind of ['receipt', 'reaction', 'vote', 'edit', 'deletion'] as const) {
      const at = this.changes.findIndex((item) => item.kind === kind);
      if (at >= 0) { this.changes.splice(at, 1); return; }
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
        if (!this.stopped) this.schedule(this.again ? 100 : this.state !== 'connected' ? 2500 : this.changes.length ? 1000 : 10000);
      });
    return this.running;
  }
  // The local socket needs no inbound route through Docker. New messages are
  // read over REST, which also covers missed notifications. Only changes to
  // existing messages come from the event itself, as REST does not list them.
  private subscribe() {
    if (this.config.callback || this.events || this.stopped) return;
    const url = new URL('/ws', this.config.url);
    url.protocol = 'ws:';
    url.searchParams.set('session', 'default');
    url.searchParams.set('events', eventNames.join(','));
    url.searchParams.set('x-api-key', this.config.apiKey);
    const events = new WebSocket(url);
    this.events = events;
    events.onmessage = (message) => {
      let event: unknown;
      try { event = JSON.parse(String(message?.data)); } catch { /* A bare wake-up still triggers a pull. */ }
      this.wake(event);
    };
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
    if (webhookCurrent(this.config, current)) this.webhookRetry.misses = 0;
    // Not while a code is shown: a restart would replace the code being scanned.
    else if (current.status !== 'SCAN_QR_CODE' && Date.now() >= this.webhookRetry.at) {
      // Counted before the request: a failure and a config WAHA did not keep both wait longer.
      this.webhookRetry.at = Date.now() + Math.min(webhookRetryMs * 2 ** this.webhookRetry.misses++, webhookRetryMaxMs);
      // WAHA stops and starts the session to apply it; the link to the phone stays.
      await this.api.json(sessionPath, 'PUT', { config: sessionConfig(this.config, this.binding) });
      return;
    }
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
    // Without a network, an unlinked GOWS session reports "QR timeout" (FAILED) and
    // "disconnected" (STARTING) together, in either order. When STARTING comes last it stays
    // for good: no code will ever follow, and only a restart ends it. A linked session has no
    // QR events, and its STARTING means that it is still reconnecting by itself.
    if (current.status === 'STARTING' && !account && !current.me) {
      this.startingSince ??= Date.now();
      if (Date.now() - this.startingSince >= unlinkedStartLimit) {
        this.startingSince = undefined;
        await this.api.json(sessionPath + '/restart', 'POST');
      }
    } else this.startingSince = undefined;
    if (current.status !== 'WORKING' || !current.me?.id) return this.transition('reconnecting');
    if (account && current.me.id !== account) return this.transition('conflict');
    if (!account) this.hooks.authSet('waha:account', current.me.id);
    this.self = [current.me.id, current.me.lid ?? undefined];
    if (this.state !== 'connected' || Date.now() >= this.nextCatalog) {
      const groups = await this.loadGroups();
      if (this.stopped) return;
      this.hooks.discoverGroups?.(groups);
      this.nextCatalog = Date.now() + 60000;
      // Private chats are offered from the provider's own list; a failure here
      // leaves the connection and the existing catalog untouched.
      const direct = await this.directory.discover().catch(() => []);
      if (this.stopped) return;
      if (direct.length) this.hooks.discoverDirect?.(direct);
    }
    this.transition('connected');
    await this.catchUp();
    await this.applyChanges();
    for (const g of this.hooks.granted?.() ?? []) await this.subscribePresence(g);
  }
  /** Typing from others in a chat a child may open. Each chat is asked once per connection;
   * a refusal is not repeated until the next one. */
  private async subscribePresence(g: string) {
    if (this.stopped || this.state !== 'connected' || this.subscribed.has(g) || !this.hooks.allowed(g)) return;
    this.subscribed.add(g);
    await this.api.json('default/presence/' + encodeURIComponent(providerId(g)) + '/subscribe', 'POST').catch(() => undefined);
  }
  async approved(g: string) {
    await this.subscribePresence(g);
  }
  async groups() {
    if (this.stopped || this.state !== 'connected') throw new Error('WAHA not connected');
    return this.loadGroups();
  }
  private async loadGroups() {
    return loadCatalog(this.api, this.knownGroups);
  }
  private async admit(row: Envelope, history = false, chat?: string) {
    const msg = incoming(row);
    if (!msg || this.stopped) return;
    const info = row._data.Info;
    if (!msg.fromMe) {
      this.directory.link(info.Sender, info.SenderAlt);
      for (const id of [info.Sender, info.SenderAlt]) if (id) this.directory.seen(bareId(localId(id))!, info.PushName);
    }
    if (conversationKind(msg.groupId) === 'direct') {
      // The same person under the other identity stays in the chat the family already has.
      if (!chat && !this.hooks.allowed(msg.groupId)) await this.directory.resolveLids([msg.groupId]).catch(() => undefined);
      if (this.stopped) return;
      const known = chat ?? this.directory.knownAs(msg.groupId) ?? this.directory.preferredId(msg.groupId);
      msg.groupId = known;
      if (!this.hooks.allowed(known)) this.hooks.discoverDirect?.([{ id: known, title: this.directory.title(known), kind: 'direct' }]);
    }
    const g = msg.groupId;
    if (!this.hooks.allowed(g)) {
      this.nextCatalog = 0;
      return;
    }
    msg.guard = () => !this.stopped;
    if (history) msg.history = {};
    if (msg.mime && !msg.restricted) msg.download = () => this.api.media(row, this.hooks.maxMedia);
    if (msg.text && !msg.restricted) await this.mentions(row, msg, g);
    if (this.stopped) return;
    await this.hooks.incoming(msg);
  }
  /** Show mentioned people by name; one without a usable name reads as a neutral word. */
  private async mentions(row: Envelope, msg: Pick<Incoming, 'text' | 'mentions' | 'mentioned'>, g: string) {
    const ids = mentionedIds(row);
    if (!ids.length) return;
    msg.mentioned = true;
    if (conversationKind(g) === 'group') {
      // A participant listed under a LID also names its phone number, and vice versa.
      const members = await this.participants(g).catch(() => []);
      for (const p of members) if (p.phoneNumber) this.directory.link(p.id, p.phoneNumber);
    }
    await this.directory.resolve(ids.filter((id) => msg.text.includes('@' + id.split('@')[0])));
    if (this.stopped) return;
    const resolved = resolveMentions(msg.text, ids, (id) => this.directory.name(id), (id) => this.isSelf(id));
    msg.text = resolved.text;
    if (resolved.mentions) msg.mentions = resolved.mentions;
  }
  /** The family's own account, under either identity. */
  private isSelf(id: string) {
    return this.self.some((x) => !!x && bareId(localId(x)) === id);
  }
  /** Group members who can be mentioned, named from the directory. Members known only by a
   * number are left out: a suggestion must never show one. The account itself is not listed.
   * Suggestions may use a recent copy of the membership; a send asks for it `fresh`, so no one
   * who has left the group can be mentioned. */
  async members(g: string, fresh = false): Promise<ChatMember[]> {
    this.requireConnected();
    if (conversationKind(g) !== 'group') throw new Error('Not a group');
    const people: string[] = [];
    for (const p of await this.participants(g, fresh)) {
      const id = bareId(localId(p.id)), phone = p.phoneNumber ? bareId(localId(p.phoneNumber)) : undefined;
      if (!id || conversationKind(id) !== 'direct') continue;
      if (phone) this.directory.link(id, phone);
      if (this.isSelf(id) || phone && this.isSelf(phone) || people.includes(id)) continue;
      people.push(id);
    }
    await this.directory.names(people);
    this.requireConnected();
    return people.flatMap((id) => {
      const name = displayName(this.directory.name(id));
      return name ? [{ id, name }] : [];
    });
  }
  /** Runs inside the tick, after the page pull, so an original precedes its change. */
  private async applyChanges() {
    // Receipts for one message are gathered and written once: a large group
    // can deliver hundreds of them together.
    this.receipts = new Map();
    try {
      for (const item of this.changes.splice(0)) {
        if (this.stopped) return;
        const done = await item.apply().catch(() => false);
        // The provider may list an original a moment after announcing its edit.
        if (!done && ++item.attempts < 5) this.changes.push(item);
      }
    } finally {
      const pending = this.receipts;
      this.receipts = undefined;
      for (const { g, id, patch } of pending.values())
        if (!this.stopped && this.hooks.allowed(g)) this.hooks.update(g, id, patch);
    }
  }
  private patchReceipt(g: string, id: string, patch: Partial<StoredMessage>) {
    if (this.receipts) this.receipts.set(g + '\n' + id, { g, id, patch });
    else this.hooks.update(g, id, patch);
  }
  private async applyChange({ message, author }: Change) {
    if (conversationKind(message.groupId) === 'direct') message.groupId = this.directory.knownAs(message.groupId) ?? message.groupId;
    const g = message.groupId;
    if (!this.hooks.allowed(g)) return true;
    if (message.edited) {
      const existing = this.hooks.getMessage(g, message.id);
      if (!existing) return false;
      if (existing.deleted || existing.restricted || existing.kind === 'unsupported' || readOnlyKind(existing.kind)) return true;
      // An edit may only change its author's own message.
      if (!sameAuthor(author, (await this.original(g, message.id))._data.Info)) return true;
      message.kind = existing.kind;
    }
    message.guard = () => !this.stopped;
    await this.hooks.incoming(message);
    return true;
  }
  /** Counts a vote, or keeps it until its poll arrives (service ingest). */
  private async applyVote({ chat, vote }: PollVote) {
    const g = conversationKind(chat) === 'direct' ? this.directory.knownAs(chat) ?? chat : chat;
    if (!this.hooks.allowed(g)) return true;
    const self = vote.voters[0] === 'self';
    await this.hooks.incoming({ id: vote.id, groupId: g, fromMe: self, sender: self ? 'אני' : 'משתתף/ת', time: Date.now(),
      kind: 'text', text: '', providerPollVote: vote, guard: () => !this.stopped });
    return true;
  }
  private async applyReceipt({ id, level, chats, users }: MessageReceipt) {
    const g = chats.find((chat) => this.hooks.allowed(chat) && this.hooks.getMessage(chat, id));
    if (!g) return false;
    const direct = conversationKind(g) === 'direct';
    const participants = direct ? [] : await this.participants(g);
    const stored = this.hooks.getMessage(g, id);
    if (!stored?.fromMe || stored.deleted || this.stopped || !this.hooks.allowed(g)) return true;
    // Build on receipts already gathered in this pass, not yet written.
    const m = { ...stored, ...this.receipts?.get(g + '\n' + id)?.patch };
    if (direct) {
      if (m.status !== 'read' && m.status !== level) this.patchReceipt(g, id, { status: level });
      return true;
    }
    const recipient = users.map((user) => recipientOf({ participants }, user, this.self)).find(Boolean);
    const states = recipient && applyRecipientReceipt(m.groupReceipts || initialRecipients({ participants }, this.self), recipient, level);
    if (states) this.patchReceipt(g, id, { groupReceipts: states, status: groupReceiptStatus(states) });
    return true;
  }
  /** A private chat's message may be held under the person's other identity. */
  private async original(g: string, id: string) {
    try {
      return await this.api.message(g, id);
    } catch (error) {
      const other = conversationKind(g) === 'direct' ? this.directory.alias(g) : undefined;
      if (!other) throw error;
      return this.api.message(other, id);
    }
  }
  private async participants(g: string, fresh = false) {
    const known = this.participantCache.get(g);
    if (!fresh && known && Date.now() - known.at < 300_000) return known.participants;
    const participants = await this.api.participants(g);
    this.participantCache.set(g, { at: Date.now(), participants });
    return participants;
  }
  async groupPhoto(g: string) {
    this.requireConnected();
    const photo = await this.api.picture(g);
    return this.stopped ? undefined : photo;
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
    // Unchanged progress needs no write.
    if (latest > (cursor || 0) && !this.stopped) this.hooks.authSet('waha:cursor', String(latest));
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
      const chat = incoming(row)?.groupId;
      if (!chat || !this.directory.same(chat, g)) throw new Error('Unexpected chat in history');
      await this.admit(row, true, g);
    }
    return { processed: rows.length };
  }
  async send(m: Outgoing) {
    if (this.stopped || this.state !== 'connected' || m.kind === 'unsupported')
      throw new SendNotSubmittedError(new Error('Unavailable'));
    const chatId = providerId(m.groupId);
    // WhatsApp shows a mention where the text holds `@<user>` of an ID listed in `mentions`.
    let wire: ReturnType<typeof wireMentions> | undefined;
    try { wire = m.mentions?.length ? wireMentions(m.text, m.mentions) : undefined; }
    catch (error) { throw new SendNotSubmittedError(error); }
    if (m.kind === 'poll' && !m.poll) throw new SendNotSubmittedError(new Error('Poll without options'));
    const data = m.kind === 'poll'
      ? { poll: { name: m.text, options: m.poll!.options, multipleAnswers: m.poll!.multiple } }
      : m.bytes
      ? {
          caption: wire?.text ?? m.text,
          file: { data: m.bytes.toString('base64'), mimetype: m.mime, filename: m.filename },
        }
      : { text: wire?.text ?? m.text };
    m.beforeSend?.();
    // From here on a failure, a timeout included, may follow a submission: it is
    // never reported as not sent, and never retried here.
    const ack = z.object({ id: z.string() }).parse(
      await this.api.json(endpoints[m.kind], 'POST', {
        session: 'default',
        chatId,
        id: m.id,
        reply_to: m.reply?.id,
        ...(m.kind === 'poll' ? {} : { linkPreview: false }),
        ...(wire ? { mentions: wire.ids } : {}),
        ...data,
      }, m.bytes ? sendTimeout(m.bytes.length) : undefined),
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
      ...(m.kind === 'poll' ? {
        poll: { options: m.poll!.options },
        pollContext: { source: 'provider' as const, creators: [], selectable: m.poll!.multiple ? m.poll!.options.length : 1 },
      } : {}),
      mentions: m.mentions?.map(({ start, length, name }) => ({ start, length, name })),
      status: 'sent' as const,
    };
  }
  /** WAHA forwards from its own store, by message ID; the copy carries the forwarded mark. */
  async forward(from: string, m: StoredMessage, to: string, id: string, beforeSend?: () => void): Promise<Incoming> {
    if (this.stopped || this.state !== 'connected') throw new SendNotSubmittedError(new Error('Unavailable'));
    let original: Envelope;
    // The provider's own copy proves the message is still there, in that chat, and names it fully.
    try { original = await this.original(from, m.id); } catch (error) { throw new SendNotSubmittedError(error); }
    if (this.stopped || this.state !== 'connected') throw new SendNotSubmittedError(new Error('Unavailable'));
    const chatId = providerId(to);
    beforeSend?.();
    let answer: unknown;
    try {
      answer = await this.api.json('forwardMessage', 'POST', { session: 'default', chatId, messageId: original.id, id });
    } catch (error) {
      // GOWS answers 422 only for a refusal before anything is sent: no such stored message,
      // a kind it cannot forward (a poll), storage off, or an invalid target.
      if (error instanceof WahaHttpError && error.status === 422) throw new ProviderRefusedError(error);
      throw error;
    }
    const ack = z.object({ id: z.string() }).parse(answer);
    const [mine, chat, sent] = ack.id.split('_');
    if (mine !== 'true' || chat !== chatId || sent !== id) throw new Error('Unmatched acknowledgement');
    return { id, groupId: to, sender: 'אני', fromMe: true, time: Date.now(), kind: m.kind, text: m.text,
      mime: m.mime, filename: m.filename, forwarded: true, status: 'sent' };
  }
  /** The family account's vote: the whole selection, replacing any earlier vote of the
   * account ([] withdraws it). GOWS sends no event for a vote this device made, so a
   * vote the provider acknowledged is counted here. */
  async vote(g: string, m: StoredMessage, options: string[], beforeSend?: () => void) {
    this.requireConnected();
    if (m.kind !== 'poll' || m.groupId !== g) throw new SendNotSubmittedError(new Error('Not a poll'));
    beforeSend?.();
    // GOWS takes the poll's own ID alone (parseMessageIdSerialized, soft) and builds
    // the vote from the poll it stored.
    const ack = z.object({ id: z.string() }).parse(await this.api.json('sendPollVote', 'POST', {
      session: 'default', chatId: providerId(g), pollMessageId: m.id, votes: options }));
    const [mine, , id] = ack.id.split('_');
    if (mine !== 'true' || !id || id.length > 180) throw new Error('Unmatched acknowledgement');
    const latest = this.hooks.getMessage(g, m.id) ?? m, time = ownVoteTime(latest);
    await this.hooks.incoming({ id, groupId: g, fromMe: true, sender: 'אני', time: Date.now(), kind: 'text', text: '',
      providerPollVote: { target: m.id, id, time, voters: ['self'], selected: [...options] } });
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
  private requireConnected() {
    if (this.stopped || this.state !== 'connected') throw new Error('WAHA not connected');
  }
  private ownPath(g: string, m: StoredMessage) {
    this.requireConnected();
    if (!m.fromMe || m.groupId !== g) throw new Error('Not our message');
    return this.api.messages(g) + '/' + encodeURIComponent('true_' + providerId(g) + '_' + m.id);
  }
  async react(g: string, m: StoredMessage, emoji: string, beforeSend?: () => void) {
    this.requireConnected();
    // In a group, the provider needs the original sender, which only its full message ID carries.
    const { id } = await this.original(g, m.id);
    this.requireConnected();
    beforeSend?.();
    await this.api.json('reaction', 'PUT', { session: 'default', messageId: id, reaction: emoji });
    const time = Date.now();
    await this.hooks.incoming({ id: m.id, groupId: g, fromMe: true, sender: 'אני', time, kind: 'text', text: '',
      reaction: { target: m.id, actor: 'self', emoji, time } });
  }
  async edit(g: string, m: StoredMessage, text: string) {
    await this.api.json(this.ownPath(g, m), 'PUT', { text, linkPreview: false });
    // The edit is sent as plain text, so no earlier mention is shown as one any more.
    this.hooks.update(g, m.id, { text, mentions: [], edited: true, editTime: Math.floor(Date.now() / 1000) * 1000 });
  }
  async delete(g: string, m: StoredMessage) {
    await this.api.json(this.ownPath(g, m), 'DELETE');
    this.hooks.update(g, m.id, { text: '', deleted: true });
  }
  async lookupDirect(phone: string) {
    this.requireConnected();
    const found = await this.directory.lookup(phone);
    this.requireConnected();
    return found;
  }
  /** GOWS sends WhatsApp's chat state (typing or paused) to this chat only; it does not
   * mark the account online (WAHA_PRESENCE_AUTO_ONLINE=false keeps it offline). */
  async presence(g: string, active: boolean) {
    this.requireConnected();
    await this.api.json(active ? 'startTyping' : 'stopTyping', 'POST', { session: 'default', chatId: providerId(g) });
  }
  /** Read receipts for messages others sent, by their full provider IDs. WAHA's sendSeen
   * without IDs would read the whole chat's last 7 days, so it is never called without them. */
  async read(g: string, messages: StoredMessage[], beforeSend?: () => void) {
    this.requireConnected();
    const wanted = new Map(messages
      .filter((m) => m.groupId === g && !m.fromMe && !m.deleted && !m.restricted)
      .map((m) => [m.id, Math.floor(m.time / 1000)]));
    if (!wanted.size) return;
    // A private chat's messages may be held under the person's other identity.
    const chats = conversationKind(g) === 'direct' ? [g, this.directory.alias(g)].filter((x): x is string => !!x) : [g];
    for (const chat of chats) {
      const ids = await this.unreadIds(chat, wanted);
      this.requireConnected();
      if (!this.hooks.allowed(g)) return;
      if (ids.length) {
        // Paging awaited the provider: whatever was allowed then is checked again now.
        beforeSend?.();
        await this.api.json('sendSeen', 'POST', { session: 'default', chatId: providerId(chat), messageIds: ids, type: 'read' });
      }
      if (!wanted.size) return;
    }
  }
  /** The provider's full IDs (`false_<chat>_<id>`, in a group `…_<sender>`) of the wanted
   * messages held in `chat`, read from pages that cover their time span. Found ones leave `wanted`. */
  private async unreadIds(chat: string, wanted: Map<string, number>) {
    const times = [...wanted.values()];
    const span = '&filter.timestamp.gte=' + Math.min(...times) + '&filter.timestamp.lte=' + Math.max(...times);
    const group = conversationKind(chat) === 'group', ids: string[] = [];
    for (let page = 0; page < readPages && wanted.size; page++) {
      const rows = z.array(z.unknown()).parse(await this.api.json(this.api.messages(chat) +
        '?downloadMedia=false&sortOrder=asc&limit=100&offset=' + page * 100 + span));
      for (const value of rows) {
        const parsed = envelope.safeParse(value);
        if (!parsed.success) continue;
        const row = parsed.data, id = row._data.Info.ID, prefix = 'false_' + row.from + '_' + id;
        if (row.fromMe || localId(row.from) !== chat || !wanted.has(id)) continue;
        // In a group the receipt names the sender, which only the full ID carries.
        if (group ? !row.id.startsWith(prefix + '_') || !row.id.slice(prefix.length + 1).includes('@') : row.id !== prefix) continue;
        ids.push(row.id);
        wanted.delete(id);
      }
      if (rows.length < 100) break;
    }
    return ids;
  }
}
