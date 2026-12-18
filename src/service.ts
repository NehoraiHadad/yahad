import {newPollState,recoverPollState,observedPollResults} from './polls/receive.js';
import {acceptPollVote,acceptProviderPollVote,drainPollVotes,clearPollVotes} from './polls/pending.js';
import {publicPollVote} from './polls/provider.js';
import type {ObservedPollResults,PublicPollVote} from './polls/types.js';
import {readOnlyKind,sharedText} from './rich-content.js';
import { confirmedSend } from './send-outcome.js';
import { conversationKind } from './conversation-id.js';
import { applyReactions, queueReaction, pendingReactions, clearPendingReactions } from './message-reactions.js';
import { messageActions } from './message-actions.js';
import { neutralMentions } from './mentions.js';
import { markedId, standing } from './name-marker.js';
import { rawAtOriginalTime, boundedEditTime } from './message-edits.js';
import { temporaryMessageText, restrictedStoredMessage, restrictedPlaceholder } from './connectors/message-retention.js';
import { pollDisplay, invalidPollText } from './poll-display.js';
import { GroupPhotoCache } from './group-photos.js';
import { randomUUID, randomBytes } from 'node:crypto';
import { Store, MediaStorageLimit, type User } from './store.js';
import { MediaUnavailable } from './connectors/media-failure.js';
import { mediaAttemptDue, recordMediaFailure, clearMediaAttempt, type MediaOutcome } from './media-attempts.js';
import { MockConnector } from './connectors/mock.js';
import { WahaApi } from './connectors/waha-api.js';
import { WahaConnector, stageWaha } from './connectors/waha.js';
import { BaileysConnector } from './connectors/baileys.js';
import { HistoryTracker } from './history.js';
import { classifyFailure } from './diagnostics.js';
import { PairingDataUnreadable } from './connectors/types.js';
import type {
  Connector,
  ConnectorHooks,
  ConnectionState,
  Incoming,
  StoredMessage,
  Capabilities,
} from './connectors/types.js';
const deliveryRank = (status: StoredMessage['status'] | undefined) => ['sent', 'delivered', 'read'].indexOf(status ?? 'unknown');
export class AppError extends Error {
  /** `cause` is kept for the diagnostics report as a class name and storage kind only. */
  constructor(
    public status: number,
    public code: string,
    options?: { cause?: unknown },
  ) {
    super(code, options);
  }
}
export const deny = () => new AppError(404, 'NOT_FOUND');
/** The diagnostics cause of a failure: unreadable pairing, or a storage kind. */
export const failureCause = (error: unknown) => error instanceof PairingDataUnreadable ? 'pairing_unreadable' as const : classifyFailure(error);
export interface PublicMessage extends Omit<StoredMessage, 'raw' | 'replyId' | 'reactions' | 'reactionTimes' | 'editTime' | 'originalTimeKnown' | 'pollState' | 'sendRequestHash' | 'sendAcknowledged' | 'groupReceipts'> {
  pollResults?: ObservedPollResults;
  /** The family account's own vote, on a poll it can vote on here. */
  pollVote?: PublicPollVote;
  reply?: { id: string; text: string; sender: string; available?: boolean };
  reactions: { emoji: string; count: number; mine: boolean }[];
  actions?: {reply:boolean;reactions:boolean;edit:boolean;delete:boolean;forward?:boolean};
}
export class ChatService {
  readonly histories: HistoryTracker;
  private photos = new GroupPhotoCache();
  connectors = new Map<string, Connector>();
  states = new Map<string, { state: ConnectionState; qr?: string }>();
  listeners = new Set<(family: string, group: string | undefined, type: string) => void>();
  private connectionOps = new Set<string>();
  private generations = new Map<string, number>();
  private historyCalls = new WeakMap<Connector,number>();
  private ingestionBudgets = new Map<string,{active:number}>();
  private historyRates = new Map<string,number[]>();
  constructor(
    readonly store: Store,
    readonly factory?: (h: ConnectorHooks) => Connector,
  ) {
    // A timed-out history request is announced like any other history change.
    this.histories = new HistoryTracker(store, undefined, (f, g) => { if (this.store.retained(f, g)) this.notify(f, g, 'history'); });
    for (const r of store.all('SELECT family_id,state FROM family_connections'))
      this.states.set(r.family_id, { state: r.state === 'connected' ? 'reconnecting' : r.state });
  }
  notify(f: string, g: string | undefined, type = 'refresh') {
    for (const fn of this.listeners) fn(f, g, type);
  }
  async boot() {
    // One family's failed start must not stop the server or the other families.
    for (const row of this.store.all('SELECT id FROM families WHERE linked=1'))
      await this.connect(row.id).catch(error => this.recordConnectFailure(row.id, error));
  }
  requireGroup(user: User, g: string) {
    if (!this.store.allowed(user, g)) throw deny();
  }
  requirePhotoGroup(user: User, g: string) {
    this.requireGroup(user, g);
  }
  async groupPhoto(user: User, g: string) {
    this.requirePhotoGroup(user, g);
    const c = this.connectors.get(user.familyId);
    if (!c?.groupPhoto || this.states.get(user.familyId)?.state !== 'connected') return;
    const photo = await this.photos.get(c, JSON.stringify([user.familyId, g]), () => {
      // A queued request may outlive its original grant or connection.
      this.requirePhotoGroup(user, g);
      if (this.connectors.get(user.familyId) !== c || this.states.get(user.familyId)?.state !== 'connected')
        return Promise.resolve(undefined);
      return c.groupPhoto!(g);
    });
    this.requirePhotoGroup(user, g);
    return this.connectors.get(user.familyId) === c && this.states.get(user.familyId)?.state === 'connected' ? photo : undefined;
  }
  connector(f: string) {
    const c = this.connectors.get(f);
    if (!c) throw new AppError(409, 'NOT_CONNECTED');
    return c;
  }
  private knownGroups(f: string) {
    return this.store.groupIds(f).filter(id => conversationKind(id) === 'group');
  }
  private linkedPhone(f: string) {
    const creds = this.store.authGet(f, 'creds');
    if (!creds) return;
    try {
      const id = JSON.parse(creds)?.me?.id;
      return typeof id === 'string' ? /^(\d+)(?::\d+)?@s\.whatsapp\.net$/.exec(id)?.[1] : undefined;
    } catch { return; }
  }
  async migrateWaha(f: string, sid: string, cancel = false) {
    const { config } = this.store;
    if (this.connectionOps.has(f)) throw new AppError(409, 'CONNECTION_BUSY');
    if (!config.wahaUpgrade || !config.waha || !config.realAllowed || config.connector !== 'baileys')
      throw deny();
    this.connectionOps.add(f);
    try {
      const check = () => {
        const current = this.store.session(sid);
        if (current?.user.role !== 'parent' || current.user.familyId !== f) throw deny();
        const families = this.store.all('SELECT id,linked FROM families');
        if (families.length !== 1 || families[0].id !== f ||
            this.store.one('SELECT value FROM instance_metadata WHERE key=?', 'disconnect-history:' + f)?.value === 'deleting')
          throw new AppError(409, 'CONNECTION_BUSY');
        const phone = families[0].linked ? this.linkedPhone(f) : undefined;
        if (families[0].linked ? !phone : this.connectors.has(f) || this.store.one('SELECT 1 FROM auth'))
          throw new AppError(409, 'CONNECTION_BUSY');
        return phone;
      };
      const phone = check();
      let account: string | undefined;
      const pending = 'waha:pending';
      const binding = this.store.authGet(f, pending) || randomUUID();
      try {
        if (phone) {
          if (!this.store.authGet(f, pending)) this.store.authSet(f, pending, binding);
          const result = await stageWaha(config.waha, binding, phone, cancel, () => this.knownGroups(f));
          if (check() !== phone || this.store.authGet(f, pending) !== binding)
            throw new AppError(409, 'CONNECTION_BUSY');
          if (cancel) {
            this.store.authSet(f, pending, null);
            return { cancelled: true };
          }
          if (!result.account) return { pending: true, qr: result.qr, mismatch: result.mismatch };
          account = result.account;
        } else {
          if (cancel) throw deny();
          const api = new WahaApi(config.waha);
          await api.verifyVersion();
          if (await api.json('sessions/default') !== null) throw new Error('Existing WAHA session');
        }
      } catch (cause) {
        if (cause instanceof AppError) throw cause;
        throw new AppError(502, 'CONNECT_FAILED', { cause });
      }
      this.store.tx(() => {
        if (check() !== phone) throw new AppError(409, 'CONNECTION_BUSY');
        if (account) {
          this.store.run('DELETE FROM auth WHERE family_id=?', f);
          this.store.authSet(f, 'waha:binding', binding);
          this.store.authSet(f, 'waha:account', account);
        }
        this.store.run('DELETE FROM grants WHERE family_id=?', f);
        this.store.run("DELETE FROM chat_unread WHERE family_id=? AND user_id IN (SELECT id FROM users WHERE role='child')", f);
        this.store.run("DELETE FROM sessions WHERE family_id=? AND user_id IN (SELECT id FROM users WHERE role='child')", f);
        this.store.run("UPDATE instance_metadata SET value='waha' WHERE key='connector'");
      });
      config.connector = 'waha';
      this.generations.set(f, (this.generations.get(f) || 0) + 1);
      const previous = this.connectors.get(f);
      this.connectors.delete(f);
      this.states.delete(f);
      this.histories.forget(f);
      this.notify(f, undefined, 'reset');
      if (previous) {
        this.photos.clear(previous);
        await previous.stop(false).catch(() => {});
      }
      if (account) await this.connectFamily(f);
      return { ok: true };
    } finally { this.connectionOps.delete(f); }
  }
  async connect(f: string) {
    if (this.connectionOps.has(f)) throw new AppError(409, 'CONNECTION_BUSY');
    this.connectionOps.add(f);
    try { await this.connectFamily(f); } finally { this.connectionOps.delete(f); }
  }
  private createConnector(f: string, hooks: ConnectorHooks): Connector {
    if (this.factory) return this.factory(hooks);
    const config = this.store.config;
    switch (config.connector) {
      case 'mock': return new MockConnector(hooks);
      case 'waha': {
        if (!config.waha) throw new AppError(409, 'CONNECT_FAILED');
        return new WahaConnector(hooks, config.waha, () => this.knownGroups(f));
      }
      case 'baileys': {
        const budget = this.ingestionBudgets.get(f) ?? { active: 0 };
        this.ingestionBudgets.set(f, budget);
        return new BaileysConnector(hooks, undefined, budget);
      }
    }
  }
  private async connectFamily(f: string) {
    if (this.store.one('SELECT value FROM instance_metadata WHERE key=?', 'disconnect-history:' + f)?.value === 'deleting')
      throw new AppError(409, 'DELETION_INCOMPLETE');
    const config = this.store.config;
    if (config.connector === 'waha' && (!config.realAllowed || !config.waha ||
        this.store.all('SELECT id FROM families').length !== 1))
      throw new AppError(409, 'CONNECT_FAILED');
    const resetAuth = this.states.get(f)?.state === 'needs_pairing';
    if (this.connectors.has(f)) {
      const state = this.states.get(f)?.state;
      const existing = this.connectors.get(f);
      if (state === 'conflict' && existing?.retryPairing) return existing.retryPairing();
      if (state === 'needs_pairing' || state === 'conflict' || state === 'idle') {
        this.photos.clear(this.connectors.get(f)!);
        await this.connectors.get(f)!.stop();
        this.connectors.delete(f);
      } else return;
    }
    const generation = (this.generations.get(f) || 0) + 1;
    this.generations.set(f, generation);
    const active = () => this.generations.get(f) === generation;
    this.store.run('DELETE FROM instance_metadata WHERE key=?', 'disconnect:' + f);
    this.store.run('DELETE FROM instance_metadata WHERE key=?', 'disconnect-history:' + f);
    const hooks: ConnectorHooks = {
      discoverGroups: chats => {
        if (!active()) return;
        this.reconcileGroups(f, chats.filter(c => conversationKind(c.id) === 'group'));
      },
      discoverDirect: chats => {
        if (!active()) return;
        const safe = chats.filter(c => conversationKind(c.id) === 'direct');
        if (!safe.length) return;
        const existing = this.store.groupTitles(f);
        if (this.store.syncGroups(f, safe.map(c => ({...c, title: c.title === 'שיחה פרטית' ? existing.get(c.id) || c.title : c.title}))))
          this.notify(f, undefined, 'groups');
      },
      historyEmpty:id=>{if(active())for(const g of this.histories.empty(f,id))if(this.store.retained(f,g))this.notify(f,g,'history');},
      retentionToken: g => active() && this.store.retained(f,g) ? this.store.groupKey(f,g).toString('hex') : undefined,
      history: notice => {
        if (!active() || !this.store.retained(f,notice.groupId)) return;
        this.histories.notice(f,notice); this.notify(f,notice.groupId,'history');
      },
      maxMedia: this.store.config.maxMedia,
      allowed: (g) => active() && this.store.retained(f, g),
      granted: () => active() ? this.store.all('SELECT DISTINCT group_id FROM grants WHERE family_id=? ORDER BY group_id', f).map(row => String(row.group_id)) : [],
      incoming: async m => {
        const permitted = () => active() && (!m.guard || m.guard());
        if (!permitted()) return;
        const existed = this.store.getMessage(f,m.groupId,m.id);
        await this.ingest(f,m,permitted);
        if (m.history && permitted() && !existed && this.store.getMessage(f,m.groupId,m.id))
          this.histories.stored(f,m.groupId,m.history.requestId);
      },
      state: (state, qr) => {
        if (!active()) return;
        if(['connecting','reconnecting','needs_pairing','conflict'].includes(state))this.histories.forget(f);
        this.states.set(f, { state, qr });
        this.store.run(
          'INSERT INTO family_connections VALUES(?,?,?) ON CONFLICT(family_id) DO UPDATE SET state=excluded.state,changed=excluded.changed',
          f,
          state,
          Date.now(),
        );
        if (['reconnecting', 'needs_pairing', 'conflict'].includes(state))
          this.store.diagnostics.record(f, 'connector', 0, { code: 'CONNECTION_CHANGED' });
        if (state === 'needs_pairing') {
          this.store.run('DELETE FROM auth WHERE family_id=?', f);
          this.store.run('UPDATE families SET linked=0 WHERE id=?', f);
        }
        this.notify(f, undefined, 'connection');
      },
      update: (g, id, patch) => { if (active()) this.update(f, g, id, patch); },
      typing: (g, active) => {
        if (this.generations.get(f) === generation && this.store.retained(f, g)) this.notify(f, g, active ? 'typing' : 'paused');
      },
      authGet: (key) => active() ? this.store.authGet(f, key) : undefined,
      authSet: (key, v) => { if (active()) this.store.authSet(f, key, v); },
      authBatch: (data) =>
        this.store.tx(() => {
          if (!active()) return;
          for (const [k, v] of Object.entries(data)) this.store.authSet(f, k, v);
        }, f),
      getMessage: (g, id) => active() ? this.store.getMessage(f, g, id) : undefined,
      disconnected: statusCode => { if (active()) this.store.diagnostics.recordDisconnect(f, statusCode); },
      connectFailed: error => { if (active()) this.recordConnectFailure(f, error); },
    };
    if (resetAuth) {
      this.store.run('DELETE FROM auth WHERE family_id=?', f);
    }
    const c = this.createConnector(f, hooks);
    this.connectors.set(f, c);
    this.store.run('UPDATE families SET linked=1 WHERE id=?', f);
    try {
      await this.store.diagnostics.measureAsync(f, 'connector', () => c.start());
    } catch (error) {
      if (!active()) throw new AppError(502, 'CONNECT_FAILED', { cause: error });
      this.photos.clear(c);
      this.connectors.delete(f);
      await Promise.resolve(c.stop()).catch(() => undefined);
      // Only unreadable pairing data is a reason to ask for a new QR. Any other local
      // failure keeps the saved link (boot or the parent's next click retries with it).
      const state = error instanceof PairingDataUnreadable ? 'needs_pairing' : 'idle';
      this.states.set(f, { state });
      this.store.run(
        'INSERT INTO family_connections VALUES(?,?,?) ON CONFLICT(family_id) DO UPDATE SET state=excluded.state,changed=excluded.changed',
        f, state, Date.now());
      this.notify(f, undefined, 'connection');
      throw new AppError(502, state === 'needs_pairing' ? 'PAIRING_UNREADABLE' : 'CONNECT_FAILED', { cause: error });
    }
    // The link is up; a failed catalog read reports GROUP_SYNC_FAILED and leaves the state as it is.
    if (this.states.get(f)?.state === 'connected') await this.syncGroups(f);
  }
  /** Record a connection failure that no HTTP request reports (reconnects, boot). */
  private recordConnectFailure(f: string, error: unknown) {
    const cause = error instanceof AppError ? error.cause ?? error : error;
    this.store.diagnostics.recordError(f, {
      code: error instanceof AppError ? error.code : cause instanceof PairingDataUnreadable ? 'PAIRING_UNREADABLE' : 'CONNECT_FAILED',
      route: 'connector', error: cause, cause: failureCause(cause) });
  }
  async syncGroups(f: string) {
    const connector = this.connector(f), generation = this.generations.get(f);
    let groups: import('./connectors/types.js').ChatGroup[];
    try { groups = await connector.groups(); }
    catch (error) { throw new AppError(502, 'GROUP_SYNC_FAILED', { cause: error }); }
    // A refresh that finishes after unlink must not revoke retained groups.
    if (this.connectors.get(f) !== connector || this.generations.get(f) !== generation) return;
    this.reconcileGroups(f, groups);
  }
  /** Writes and notifies only on a real change: a provider reloading an unchanged
   * catalogue must not make clients re-verify (and close) the open chat. */
  private reconcileGroups(f: string, groups: import('./connectors/types.js').ChatGroup[]) {
    let changed = this.store.syncGroups(f, groups) > 0;
    const ids = new Set(groups.map((g) => g.id));
    for (const id of this.store.groupIds(f))
      if (conversationKind(id) === 'group' && !ids.has(id)) {
        for (const u of this.store.all(
          'SELECT user_id FROM grants WHERE family_id=? AND group_id=?',
          f,
          id,
        ))
          this.store.grant(f, u.user_id, id, false);
        // Membership loss, not child-grant removal, ends family retention.
        this.store.purgeGroup(f, id);
        this.store.run('DELETE FROM groups WHERE family_id=? AND id=?', f, id);
        this.histories.forget(f, id);
        this.notify(f, id, 'revoked');
        changed = true;
      }
    if (changed) this.notify(f, undefined, 'groups');
  }
  async grant(f: string, u: string, g: string, on: boolean) {
    this.store.grant(f, u, g, on);
    const photoConnector = this.connectors.get(f);
    if (photoConnector) this.photos.clear(photoConnector);
    this.notify(f, g, 'revoked');
    if (on) await this.connectors.get(f)?.approved?.(g);
    if (!this.store.retained(f,g)) this.histories.forget(f,g);
  }
  historyStatus(f: string,g: string) {
    const c=this.connectors.get(f);
    if (c?.capabilities.storedHistory)
      return this.histories.view(f,g,this.states.get(f)?.state === 'connected' ? undefined : 'offline');
    let reason = !c || this.states.get(f)?.state !== 'connected' ? 'offline' :
      !c.capabilities.historyRequest || !c.historyAnchor ? 'unsupported' : undefined;
    const anchor = !reason ? this.histories.anchor(f,g,m=>c!.historyAnchor!(g,m)) : undefined;
    if (!reason && !anchor?.message) reason = anchor?.limited ? 'anchor_scan_limit' : 'no_anchor';
    return this.histories.view(f,g,reason);
  }
  async requestHistory(f: string,g: string) {
    if (!this.store.retained(f,g)) throw deny();
    const status=this.historyStatus(f,g);
    if (!status.requestable) return status;
    const c=this.connector(f), generation=this.generations.get(f), key=this.store.groupKey(f,g).toString('hex');
    if((this.historyCalls.get(c)||0)>=2)throw new AppError(429,'HISTORY_WAIT');
    const anchor=this.histories.anchor(f,g,m=>c.capabilities.storedHistory || c.historyAnchor!(g,m)).message;
    if (!anchor && !c.capabilities.storedHistory) return this.historyStatus(f,g);
    const recent=(this.historyRates.get(f)||[]).filter(time=>time>Date.now()-60000);
    if(recent.length>=6)throw new AppError(429,'HISTORY_WAIT');
    let request: ReturnType<HistoryTracker['begin']>;
    try { request=this.histories.begin(f,g); } catch { throw new AppError(429,'HISTORY_WAIT'); }
    if (!request) return this.historyStatus(f,g);
    this.historyRates.set(f,[...recent,Date.now()]);
    const {state,attempt}=request, storedBefore=state.stored;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      this.historyCalls.set(c,(this.historyCalls.get(c)||0)+1);
      const operation=Promise.resolve().then(()=>c.history(g,anchor)).finally(()=>this.historyCalls.set(c,Math.max(0,(this.historyCalls.get(c)||1)-1)));
      const id=await Promise.race([operation,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('timeout')),10000);})]);
      if (generation!==this.generations.get(f) || !this.store.retained(f,g) || this.store.groupKey(f,g).toString('hex')!==key) throw deny();
      if (state.attempt===attempt && state.phase==='requesting' && typeof id==='object') {
        // A store read has finished. No phone request, provider ID or future event to correlate.
        state.received+=id.processed;
        state.processed+=id.processed;
        state.requestStored=state.stored-storedBefore;
        state.phase='partial';
        state.attempt=undefined; state.deadline=undefined; state.early=undefined;
      } else if (state.attempt===attempt && state.phase==='requesting') {
        if (typeof id!=='string' || !id || id.length>256) throw new Error('request');
        state.providerId=id; state.phase='waiting'; state.deadline=Date.now()+45000;
        const early=state.early?.find(x=>x.id===id);
        if(early){state.correlated=true;state.requestStored=early.stored;if(early.ended){state.phase='partial';state.deadline=undefined;state.attempt=undefined;}}
        state.early=undefined;
      }
    } catch (error) {
      if (state.attempt===attempt) {state.phase=(error as Error).message==='timeout'?'timeout':'failed';state.incomplete=true;state.deadline=undefined;state.attempt=undefined;}
      if (error instanceof AppError) throw error;
    } finally {clearTimeout(timer);this.histories.schedule();}
    this.notify(f,g,'history');
    return this.historyStatus(f,g);
  }
  async ingest(f: string, input: Incoming, active: () => boolean = () => true) {
    const g = input.groupId;
    if (!active() || !this.store.retained(f, g)) return;
    if(readOnlyKind(input.kind) && input.kind!=='poll' && !input.restricted){
      const text=sharedText(input.text);
      input={...input,kind:text?input.kind:'unsupported',text:text||'פרטי ההודעה אינם זמינים לתצוגה.',
        unsupportedReason:text?undefined:'content-variant',raw:undefined,bytes:undefined,download:undefined,
        mime:undefined,filename:undefined,replyId:undefined,poll:undefined};
    }
    if(input.kind==='poll' && !input.restricted){
      const display=pollDisplay(input.text,input.poll?.options);
      input={...input,kind:display?'poll':'unsupported',text:display?.text||invalidPollText,poll:display?.poll,
        unsupportedReason:display?undefined:'poll-invalid',raw:undefined,bytes:undefined,download:undefined,
        mime:undefined,filename:undefined,replyId:undefined};
    }
    if(input.pollVote && !input.restricted){
      if(acceptPollVote(this.store,f,g,input.pollVote))this.notify(f,g);
      return;
    }
    if(input.providerPollVote && !input.restricted){
      if(acceptProviderPollVote(this.store,f,g,input.providerPollVote))this.notify(f,g);
      return;
    }
    if (input.reaction && !input.restricted) {
      const target = this.store.getMessage(f, g, input.reaction.target);
      const event={...input.reaction,time:input.reaction.time??input.time};
      if (!target) { queueReaction(this.store,f,g,event); return; }
      if (target.deleted || target.restricted) return;
      applyReactions(target,[event]);
      this.store.putMessage(f,target,false);this.notify(f,g);
      return;
    }
    const existing = this.store.getMessage(f, g, input.id);
    if (existing?.deleted) return;
    if (existing?.restricted && !input.deleted) return;
    if (input.restricted) {
      clearPendingReactions(this.store,f,g,input.id);
      clearPollVotes(this.store,f,g,input.id);
      if (existing?.mediaId) this.store.deleteMedia(f, g, existing.mediaId);
      this.store.putMessage(f, { id: input.id, groupId: g, sender: existing?.sender || input.sender.slice(0,80),
        fromMe: existing?.fromMe ?? input.fromMe, time: existing?.time ?? Date.now(),
        kind: 'unsupported', text: temporaryMessageText,
        restricted: true, status: existing?.status || input.status || 'unknown', reactions: {} }, !input.history);
      this.notify(f,g);
      return;
    }
    if (input.deleted) {
      this.update(f, g, input.id, { deleted: true, text: '' });
      return;
    }
    if(existing?.kind==='poll' && input.kind==='poll' && !input.edited && !existing.edited && existing.text===input.text &&
      JSON.stringify(existing.poll?.options)===JSON.stringify(input.poll?.options)){
      let changed=false;
      if(existing.fromMe===input.fromMe){
        const recovered=recoverPollState(existing.pollState,input.pollContext,input.text,input.poll?.options);
        if(recovered && (recovered.secret!==existing.pollState?.secret ||
          JSON.stringify(recovered.creators)!==JSON.stringify(existing.pollState?.creators))){existing.pollState=recovered;changed=true;}
      }
      if(changed){this.store.tx(()=>{drainPollVotes(this.store,f,g,existing);this.store.putMessage(f,existing,false);});this.notify(f,g);}
    }
    if (input.edited && existing) {
      const editTime=boundedEditTime(input.editTime??input.time);
      if(editTime<(existing.editTime??0))return;
      if(input.kind==='unsupported' || readOnlyKind(input.kind) || readOnlyKind(existing.kind)){
        clearPollVotes(this.store,f,g,input.id);
        if(existing.mediaId)this.store.deleteMedia(f,g,existing.mediaId);
        const mismatched=readOnlyKind(existing.kind) && input.kind!==existing.kind && input.kind!=='unsupported';
        this.store.putMessage(f,{...existing,kind:!mismatched&&readOnlyKind(input.kind)?input.kind:'unsupported',
          text:mismatched?'עדכון לפורמט הודעה שונה אינו מוצג כאן. אפשר לפתוח ב־WhatsApp.':input.text.slice(0,65536),
          pollState:undefined,poll:!mismatched&&input.kind==='poll'?input.poll:undefined,raw:undefined,mediaId:undefined,
          replyId:undefined,mime:undefined,filename:undefined,unsupportedReason:mismatched?'content-variant':input.unsupportedReason,edited:true,editTime},false);
        const edited=this.store.getMessage(f,g,input.id);
        if(edited)this.store.messageEdited(f,edited);
        this.notify(f,g);return;
      }
      this.update(f, g, input.id, { text: input.text.slice(0,65536), edited: true, editTime, mentions: input.mentions,
        raw: rawAtOriginalTime(input.raw,existing.time,existing.originalTimeKnown===false?undefined:existing.raw) });
      return;
    }
    if (existing?.edited && !input.edited) {
      if(input.historicalReactions?.length)applyReactions(existing,input.historicalReactions);
      // An edit can arrive before its original. Recover original ordering and
      // sender metadata without replacing the edited content with old history.
      if ((input.raw || readOnlyKind(input.kind)) && Number.isFinite(input.time) && input.time <= existing.time) {
        this.store.putMessage(f,{...existing,time:Math.max(0,input.time),sender:input.sender.slice(0,80),
          raw:rawAtOriginalTime(existing.raw,input.time,input.raw),originalTimeKnown:true},false);
        this.notify(f,g);
      }
      return;
    }
    const mediaKind=['sticker','image','video','audio','document'].includes(input.kind);
    // A download is attempted only when its persisted outcome allows it: never after a
    // permanent failure, after a bounded backoff for a transient one, and once space
    // exists after the store was full. Bytes supplied directly need no download.
    const mediaDue=!!input.bytes||!!input.download&&mediaAttemptDue(this.store,f,g,input.id,Date.now());
    const repairMissingMedia=existing&&!existing.mediaId&&mediaKind&&
      (existing.kind===input.kind||(existing.kind==='text'&&!existing.text))&&mediaDue;
    const explainLegacyBlank=existing?.kind==='text'&&!existing.text&&input.kind==='unsupported'&&!!input.text;
    const explainUnsupported=existing?.kind==='unsupported'&&input.kind==='unsupported'&&!!input.unsupportedReason&&existing.unsupportedReason!==input.unsupportedReason;
    const upgradeDisplay=existing?.kind==='unsupported'&&readOnlyKind(input.kind);
    // A message stored as a generic "unsupported" placeholder becomes the real message
    // once the provider supplies its text or (downloadable) media.
    const upgradeUnsupported=existing?.kind==='unsupported'&&!existing.unsupportedReason&&!existing.restricted&&
      (input.kind==='text'?!!input.text.trim():mediaKind&&mediaDue);
    if (existing && input.historicalReactions?.length) {
      const before=JSON.stringify([existing.reactions,existing.reactionTimes]);
      applyReactions(existing,input.historicalReactions);
      if(JSON.stringify([existing.reactions,existing.reactionTimes])!==before){
        this.store.putMessage(f,existing,false);
        this.notify(f,g);
      }
    }
    const unchangedOtherwise =
      !!existing &&
      !explainLegacyBlank && !explainUnsupported && !upgradeDisplay &&
      existing.status !== 'pending' &&
      existing.status !== 'failed' &&
      !(existing.status === 'unknown' && confirmedSend(input.status)) &&
      (!input.fromMe || !!existing.raw || readOnlyKind(existing.kind) ||
        // A page of history repeats "sent" after receipts have raised the stored status.
        (this.store.config.connector === 'waha' && deliveryRank(existing.status) >= deliveryRank(input.status)));
    if (unchangedOtherwise && !repairMissingMedia && !upgradeUnsupported)
      return;
    // Only the media itself would change: a failed attempt writes its outcome, not the message.
    const mediaOnly=unchangedOtherwise&&!(upgradeUnsupported&&!mediaKind);
    const key = this.store.groupKey(f, g).toString('hex');
    let bytes = input.bytes;
    let failure: { outcome: MediaOutcome; size?: number } | undefined;
    if (!existing?.mediaId && !bytes && input.download && mediaDue) {
      try {
        bytes = await this.store.diagnostics.measureAsync(f, 'media_download', () => input.download!());
      } catch (error) {
        /* Metadata remains, unavailable media is honest. */
        failure = { outcome: error instanceof MediaUnavailable ? 'permanent' : 'transient' };
      }
    }
    if (bytes && bytes.length > this.store.config.maxMedia) { failure = { outcome: 'permanent', size: bytes.length }; bytes = undefined; }
    if (!active() || !this.store.retained(f, g) || this.store.groupKey(f, g).toString('hex') !== key) return;
    if (mediaOnly && !bytes) {
      if (failure) recordMediaFailure(this.store, f, g, input.id, failure.outcome, Date.now(), failure.size);
      return;
    }
    const current=this.store.getMessage(f,g,input.id);
    if(current?.deleted || current?.restricted || current?.edited && !input.edited)return;
    const previous=current||existing;
    const m: StoredMessage = {
      id: input.id,
      groupId: g,
      sender: input.sender.slice(0, 80),
      fromMe: input.fromMe,
      time: previous?.time ?? (Number.isFinite(input.time)
        ? Math.max(0, Math.min(input.time, Date.now() + 300000))
        : Date.now()),
      kind: previous?.mediaId ? previous.kind : input.kind,
      poll:input.kind==='poll'?input.poll:undefined,
      pollState:input.kind==='poll'&&!input.edited?
        previous?.kind==='poll'&&previous.text===input.text&&JSON.stringify(previous.poll?.options)===JSON.stringify(input.poll?.options)?previous.pollState:
        !previous?newPollState(input.pollContext,input.text,input.poll?.options):undefined:undefined,
      unsupportedReason: input.unsupportedReason,
      mentions: input.kind === 'unsupported' ? undefined : input.mentions,
      mentioned: input.kind === 'unsupported' ? undefined : input.mentioned || previous?.mentioned || undefined,
      forwarded: input.kind === 'unsupported' ? undefined : input.forwarded || previous?.forwarded || undefined,
      text:
        input.text.length > 65536
          ? input.text.slice(0, 65536) + '\n[ההודעה קוצרה בגלל מגבלת גודל]'
          : input.text,
      status:
        previous && deliveryRank(previous.status) > deliveryRank(input.status)
          ? previous.status
          : input.status || 'unknown',
      groupReceipts: previous?.groupReceipts,
      reactions: previous?.reactions || {},
      reactionTimes: previous?.reactionTimes,
      raw: input.kind === 'unsupported' || readOnlyKind(input.kind) ? undefined : input.raw || previous?.raw,
      clientId: previous?.clientId,
      sendRequestHash: previous?.sendRequestHash,
      sendAcknowledged: previous?.sendAcknowledged,
      retrySafe: previous?.retrySafe,
      authorUserId: previous?.authorUserId,
      authorLabel: previous?.authorLabel,
      edited: input.edited,
      editTime: input.edited ? boundedEditTime(input.editTime??input.time) : previous?.editTime,
      originalTimeKnown: input.edited ? previous?.originalTimeKnown ?? !!previous : previous?.originalTimeKnown,
      replyId: input.replyId && input.replyId.length<=180 && input.replyId!==input.id ? input.replyId : undefined,
      mediaId: previous?.mediaId,
      mime: previous?.mediaId ? previous.mime : input.mime,
      filename: input.filename?.replace(/[\r\n\\/]/g, '_').slice(0, 160) || previous?.filename,
    };
    const persist=()=>{
      if(input.edited)clearPollVotes(this.store,f,g,m.id);
      if(m.kind==='poll')drainPollVotes(this.store,f,g,m);
      applyReactions(m,[...pendingReactions(this.store,f,g,m.id),...(input.historicalReactions||[])]);
      this.store.putMessage(f,m,!input.history);
      clearPendingReactions(this.store,f,g,m.id);
    };
    if(m.kind==='poll')this.store.tx(persist);else persist();
    if (failure) recordMediaFailure(this.store, f, g, m.id, failure.outcome, Date.now(), failure.size);
    if (!m.mediaId && bytes && bytes.length <= this.store.config.maxMedia) {
      const mediaId = randomUUID();
      try {
        const { fileTypeFromBuffer } = await import('file-type');
        if (!active()) return;
        const type = await fileTypeFromBuffer(bytes);
        if (!active() || !this.store.retained(f, g) || this.store.groupKey(f, g).toString('hex') !== key) return;
        const safe = [
          'image/jpeg',
          'image/png',
          'image/webp',
          'image/gif',
          'video/mp4',
          'audio/ogg',
          'audio/mpeg',
          'audio/mp4',
          'audio/webm',
          'video/webm',
        ];
        const latest=this.store.getMessage(f,g,m.id);
        if (!latest || latest.deleted || latest.restricted || latest.mediaId || latest.kind!==input.kind)return;
        Object.assign(m,latest);
        m.mime=(type?.mime || 'application/octet-stream').split(';')[0];
        if(m.kind==='sticker'&&m.mime!=='image/webp'){
          m.kind='unsupported';m.text='המדבקה אינה בקובץ WebP נתמך — אפשר לפתוח אותה ב־WhatsApp.';m.raw=undefined;m.mime=undefined;
          this.store.putMessage(f,m);recordMediaFailure(this.store,f,g,m.id,'permanent',Date.now());this.notify(f,g);return;
        }
        if (m.kind !== 'document' && !safe.includes(m.mime)) {
          m.kind = 'document';
          m.filename = m.filename || 'attachment';
        }
        this.store.putMedia(f, g, mediaId, m.id, bytes);
        m.mediaId = mediaId;
        this.store.putMessage(f, m);
        clearMediaAttempt(this.store, f, g, m.id);
      } catch (error) {
        /* Full store or unavailable media must not fail text sync. */
        recordMediaFailure(this.store, f, g, m.id, error instanceof MediaStorageLimit ?
          error.reason === 'full' ? 'full' : 'permanent' : 'transient', Date.now(), bytes.length);
      }
    }
    this.notify(f, g);
  }
  update(f: string, g: string, id: string, patch: Partial<StoredMessage>) {
    let m = this.store.getMessage(f, g, id);
    const before = m ? JSON.stringify(m) : undefined;
    if (!m) {
      if (!patch.deleted || !this.store.retained(f,g)) return;
      m={id,groupId:g,sender:'',fromMe:false,time:Date.now(),kind:'text',text:'',status:'unknown',reactions:{}};
    }
    const allowed: Partial<StoredMessage> = {};
    for (const k of ['text', 'mentions', 'edited', 'editTime', 'deleted', 'status', 'groupReceipts', 'reactions', 'raw'] as const)
      if (patch[k] !== undefined && (!m.restricted || k === 'deleted' || k === 'status' || k === 'groupReceipts'))
        (allowed as any)[k] = patch[k];
    const ranks: Record<string, number> = {
      unknown: -1,
      failed: -1,
      pending: 0,
      sent: 1,
      delivered: 2,
      read: 3,
    };
    if (
      allowed.status &&
      ((allowed.status === 'failed' && ranks[m.status] >= 1) ||
        (allowed.status !== 'failed' && ranks[allowed.status] < ranks[m.status]))
    )
      delete allowed.status;
    Object.assign(m, allowed);
    if (m.deleted) {
      if (m.mediaId) this.store.deleteMedia(f, g, m.mediaId);
      m.text = '';
      m.mentions = undefined;
      m.poll = undefined;
      m.pollState=undefined;
      clearPollVotes(this.store,f,g,id);
      m.raw = undefined;
      m.mediaId = undefined;
      m.reactions = {};
      m.reactionTimes = undefined;
      m.groupReceipts = undefined;
      m.replyId = undefined;
      clearPendingReactions(this.store,f,g,id);
    }
    // Providers repeat receipts and states; an unchanged message is neither rewritten
    // nor announced. Per-recipient receipts are private (never in the public message):
    // when only they changed, they are persisted without notifying anyone.
    if (before !== undefined) {
      if (JSON.stringify(m) === before) return;
      const visible = (value: StoredMessage) => JSON.stringify({ ...value, groupReceipts: undefined });
      if (visible(m) === visible(JSON.parse(before))) { this.store.putMessage(f, m); return; }
    }
    this.store.putMessage(f, m);
    if (!m.deleted && before !== undefined && JSON.parse(before).text !== m.text) this.store.messageEdited(f, m);
    this.notify(f, g);
  }
  public(f: string, m: StoredMessage): PublicMessage {
    if(!m.deleted && restrictedStoredMessage(m))m=restrictedPlaceholder(m);
    const { raw, replyId, reactions, reactionTimes, editTime, originalTimeKnown, poll, pollState, sendRequestHash, sendAcknowledged, groupReceipts, mentioned, ...safe } = m;
    const display=!m.deleted && !m.restricted && m.kind==='poll'?pollDisplay(m.text,poll?.options):undefined;
    const target = replyId ? this.store.getMessage(f, m.groupId, replyId) : undefined;
    // A name marker is never edited, and is not deleted while the message it names stands.
    const marked = markedId(m), actions = messageActions(m, this.connectors.get(f));
    if (marked) Object.assign(actions, { edit: false, delete: actions.delete && !standing(this.store.getMessage(f, m.groupId, marked)) });
    const aggregated = new Map<string, { emoji: string; count: number; mine: boolean }>();
    for (const [actor, emoji] of Object.entries(reactions)) {
      const r = aggregated.get(emoji) || { emoji, count: 0, mine: false };
      r.count++;
      r.mine ||= actor === 'self';
      aggregated.set(emoji, r);
    }
    return {
      ...safe,
      // A mention never shows a number, whenever and however the row was stored.
      ...neutralMentions(m.text, m.mentions),
      ...((m.kind==='contact'||m.kind==='location'||m.kind==='interactive')&&!m.deleted&&!m.restricted&&!sharedText(m.text)?
        {kind:'unsupported' as const,text:'פרטי ההודעה אינם זמינים לתצוגה.',unsupportedReason:'content-variant' as const}:{}),
      ...(m.clientId ? { retrySafe: m.status === 'failed' && m.retrySafe === true,
        status: m.status === 'failed' && m.retrySafe !== true ? 'unknown' as const : m.status } : {}),
      ...(m.kind==='poll'&&!m.deleted&&!m.restricted ? display ? {poll:display.poll} : {kind:'unsupported' as const,text:invalidPollText,unsupportedReason:'poll-invalid' as const} : {}),
      pollResults:observedPollResults(m),
      pollVote:this.connectors.get(f)?.capabilities.polls?.vote ? publicPollVote(m) : undefined,
      actions,
      reactions: [...aggregated.values()],
      ...(replyId
        ? {
            reply: {
              id: replyId,
              text: target && !target.deleted && !target.restricted ? neutralMentions(target.text).text.slice(0,100) || 'קובץ מצורף' : 'ההודעה המקורית אינה זמינה',
              sender: target && !target.deleted && !target.restricted ? target.sender : '',
              available: !!target && !target.deleted && !target.restricted,
            },
          }
        : {}),
    };
  }
  async disconnect(f: string, erase: boolean) {
    if (this.connectionOps.has(f)) throw new AppError(409, 'CONNECTION_BUSY');
    this.connectionOps.add(f);
    try {
    const c = this.connectors.get(f);
    if (c) this.photos.clear(c);
    this.histories.forget(f);
    const previousResult = this.store.one('SELECT value FROM instance_metadata WHERE key=?', 'disconnect:' + f)?.value;
    const eraseLocal = () => {
      this.store.run('INSERT OR REPLACE INTO instance_metadata VALUES(?,?)', 'disconnect-history:' + f, 'deleting');
      this.store.eraseChats(f);
      this.store.run('INSERT OR REPLACE INTO instance_metadata VALUES(?,?)', 'disconnect-history:' + f, 'deleted');
    };
    if (!c && !this.store.one('SELECT linked FROM families WHERE id=?', f)?.linked && previousResult) {
      if (erase) { eraseLocal(); this.notify(f, undefined, 'reset'); }
      return { remoteRevoked: previousResult === 'confirmed', history: erase ? 'deleted' as const : 'retained' as const };
    }
    this.generations.set(f, (this.generations.get(f) || 0) + 1);
    this.connectors.delete(f);
    // Commit local revocation before waiting for the network: a crash/reboot
    // must never auto-reconnect an intentionally disconnected family.
    this.store.tx(() => {
      this.store.run('DELETE FROM auth WHERE family_id=?', f);
      this.store.run('UPDATE families SET linked=0 WHERE id=?', f);
      this.store.run('INSERT INTO family_connections VALUES(?,?,?) ON CONFLICT(family_id) DO UPDATE SET state=excluded.state,changed=excluded.changed', f, 'idle', Date.now());
      this.store.run('INSERT OR REPLACE INTO instance_metadata VALUES(?,?)', 'disconnect:' + f, 'unconfirmed');
      this.store.run('INSERT OR REPLACE INTO instance_metadata VALUES(?,?)', 'disconnect-history:' + f, erase ? 'deleting' : 'retained');
    });
    this.states.set(f, { state: 'idle' });
    this.notify(f, undefined, 'reset');
    let remoteRevoked = false;
    // Start stopping the socket immediately, but complete explicit local deletion
    // before waiting on remote logout. Interrupted deletion stays visibly pending.
    const stopped = Promise.resolve(c?.stop(true)).catch(() => undefined);
    if (erase) eraseLocal();
    remoteRevoked = (await stopped)?.remoteRevoked === true;
    this.store.run('INSERT OR REPLACE INTO instance_metadata VALUES(?,?)', 'disconnect:' + f,
      this.store.config.connector === 'mock' ? 'mock' : remoteRevoked ? 'confirmed' : 'unconfirmed');
    this.notify(f, undefined, 'connection');
    return { remoteRevoked, history: erase ? 'deleted' as const : 'retained' as const };
    } finally { this.connectionOps.delete(f); }
  }
  async close() {
    this.histories.close();
    for (const [family, connector] of this.connectors) {
      this.photos.clear(connector);
      const previous = this.states.get(family)?.state;
      await connector.stop();
      if (previous === 'needs_pairing' || previous === 'conflict') {
        this.states.set(family, { state: previous });
        this.store.run(
          'UPDATE family_connections SET state=?,changed=? WHERE family_id=?',
          previous,
          Date.now(),
          family,
        );
      }
    }
  }
}
