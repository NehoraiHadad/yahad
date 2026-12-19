import type {PollVoteSending} from '../polls/sending.js';
import type {PollContext,EncryptedPollVote,PollState,ProviderPollVote} from '../polls/types.js';
export type Kind = 'text' | 'image' | 'video' | 'document' | 'sticker' | 'audio' | 'poll' | 'contact' | 'location' | 'interactive' | 'unsupported';
export type SendKind=Exclude<Kind,'contact'|'location'|'interactive'>;
export interface PollOptions {options:string[]}
export type Receipt = 'pending' | 'sent' | 'delivered' | 'read' | 'unknown' | 'failed';
export type RecipientState = 'pending' | 'delivered' | 'read';
export interface ReactionUpdate { target: string; actor: string; emoji: string; time?: number }
export interface Capabilities {
  interactive?: {textDisplay:boolean;actions:boolean};
  contacts?: {display:boolean;send:boolean};
  location?: {display:boolean;live:boolean;send:boolean};
  roundVideo?: {receive:boolean;send:boolean};
  polls?: { identify: boolean; display?: boolean; observedResults?: boolean; create: boolean; vote: boolean; results: boolean };
  reply: boolean;
  reactions: boolean;
  image: boolean;
  video: boolean;
  document: boolean;
  sticker: boolean;
  audio: boolean;
  edit: boolean;
  delete: boolean;
  typing: boolean;
  read: boolean;
  receipts: boolean;
  historyRequest: boolean;
  /** A provider store can return pages directly, even for an empty local chat. */
  storedHistory?: boolean;
  /** The provider accepts uploads without a browser-generated JPEG. */
  providerPreviews?: boolean;
  /** Outgoing @mentions of group members (text and captions). */
  mentions?: boolean;
  /** Forwarding a stored message to another chat. */
  forward?: boolean;
  editWindowMs: number;
}
export interface ChatGroup {
  kind?: 'group' | 'direct';
  lastMessageTime?: number;
  id: string;
  title: string;
}
/** A resolved mention in `text`: `text.slice(start, start + length)` is `@` + name.
 * `self` marks a mention of the family's own account; `token` is the opaque member
 * reference an outgoing mention was sent with (never a number or a provider ID). */
export interface Mention { start: number; length: number; name: string; self?: true; token?: string }
/** A group member that can be mentioned: a provider ID (server-side only) and a display name. */
export interface ChatMember { id: string; name: string }
/** Result of looking up one phone number; nothing is sent to that person. */
export type DirectLookup = { exists: false } | { exists: true; id: string; title: string };
export interface Incoming {
  mentions?: Mention[];
  /** The provider's message names accounts (mentionedJID), resolved or not. Kept as it arrived:
   * such a message is never forwarded, whatever its text reads after an edit. */
  mentioned?: true;
  /** The provider marks the message as forwarded. */
  forwarded?: boolean;
  pollContext?: PollContext;
  pollVote?: EncryptedPollVote;
  /** A vote the provider already decrypted (WAHA GOWS). */
  providerPollVote?: ProviderPollVote;
  restricted?: boolean;
  guard?: () => boolean;
  history?: { requestId?: string };
  id: string;
  groupId: string;
  sender: string;
  fromMe: boolean;
  time: number;
  kind: Kind;
  text: string;
  unsupportedReason?: 'poll' | 'poll-vote' | 'poll-results' | 'poll-variant' | 'poll-invalid' | 'contact-variant' | 'location-invalid' | 'live-location' | 'content-variant' | 'interactive-variant';
  poll?: PollOptions;
  replyId?: string;
  mime?: string;
  filename?: string;
  raw?: string;
  bytes?: Buffer;
  download?: () => Promise<Buffer>;
  status?: Receipt;
  edited?: boolean;
  editTime?: number;
  deleted?: boolean;
  reaction?: ReactionUpdate;
  historicalReactions?: ReactionUpdate[];
}
export interface StoredMessage {
  /** Ranges into `text`; kept only while each still reads `@name` (see fitMentions). */
  mentions?: Mention[];
  /** The message carried mentions when sent or received (see Incoming.mentioned). */
  mentioned?: true;
  /** The provider marks the message as forwarded (ours included). */
  forwarded?: boolean;
  pollState?: PollState;
  restricted?: boolean;
  id: string;
  groupId: string;
  sender: string;
  fromMe: boolean;
  time: number;
  kind: Kind;
  text: string;
  unsupportedReason?: 'poll' | 'poll-vote' | 'poll-results' | 'poll-variant' | 'poll-invalid' | 'contact-variant' | 'location-invalid' | 'live-location' | 'content-variant' | 'interactive-variant';
  poll?: PollOptions;
  replyId?: string;
  mediaId?: string;
  mime?: string;
  filename?: string;
  status: Receipt;
  /** Private per-recipient receipts of our own group message, keyed by participant JID. */
  groupReceipts?: Record<string, RecipientState>;
  edited?: boolean;
  editTime?: number;
  originalTimeKnown?: boolean;
  deleted?: boolean;
  reactions: Record<string, string>;
  reactionTimes?: Record<string, number>;
  raw?: string;
  clientId?: string;
  /** Private request identity, encrypted with the message; never returned publicly. */
  sendRequestHash?: string;
  /** Connector returned a matching acknowledgement; separate from delivery receipts. */
  sendAcknowledged?: boolean;
  /** True only for a proven failure before provider submission. */
  retrySafe?: boolean;
  authorUserId?: string;
  authorLabel?: string;
}
export interface Outgoing {
  /** Recheck the originating session after preparation, immediately before provider submission. */
  beforeSend?: () => void;
  groupId: string;
  id: string;
  text: string;
  kind: SendKind;
  reply?: StoredMessage;
  bytes?: Buffer;
  mime?: string;
  filename?: string;
  /** Validated browser-made JPEG for providers requiring a client preview. */
  jpegThumbnail?: Buffer;
  /** For kind 'poll': `text` is the question. */
  poll?: { options: string[]; multiple: boolean };
  /** Ranges into `text` that read `@name`, each naming the member `id` to mention. */
  mentions?: { start: number; length: number; name: string; id: string }[];
}
export type ConnectionState =
  | 'idle'
  | 'connecting'
  | 'qr'
  | 'connected'
  | 'reconnecting'
  | 'needs_pairing'
  | 'conflict';
/** The saved pairing data cannot be decrypted or parsed, so only a new QR link can help.
 * Every other failure to open a connection is treated as an outage that is retried. */
export class PairingDataUnreadable extends Error {
  constructor(options?: { cause?: unknown }) { super('Pairing data unreadable', options); this.name = 'PairingDataUnreadable'; }
}
export interface ConnectorHooks {
  /** The provider closed the connection; only its numeric status code is passed on. */
  disconnected?: (statusCode: number | undefined) => void;
  /** Opening a connection failed locally (before any provider answer); retried unless pairing is unreadable. */
  connectFailed?: (error: unknown) => void;
  /** Only authenticated provider events may discover direct conversations. */
  discoverDirect?: (chats: ChatGroup[]) => void;
  discoverGroups?: (chats: ChatGroup[]) => void;
  historyEmpty?: (requestId: string) => void;
  retentionToken?: (group: string) => string | undefined;
  history?: (notice: HistoryNotice) => void;
  allowed: (group: string) => boolean;
  /** Chats granted to at least one child: where others' typing is worth subscribing to. */
  granted?: () => string[];
  incoming: (message: Incoming) => Promise<void>;
  state: (state: ConnectionState, qr?: string) => void;
  update: (group: string, id: string, patch: Partial<StoredMessage>) => void;
  typing: (group: string, active: boolean) => void;
  authGet: (key: string) => string | undefined;
  authSet: (key: string, value: string | null) => void;
  authBatch: (data: Record<string, string | null>) => void;
  getMessage: (group: string, id: string) => StoredMessage | undefined;
  maxMedia: number;
}
export interface Connector {
  readonly pollVoting?: PollVoteSending;
  originalAvailable?(message: StoredMessage): boolean;
  readonly capabilities: Capabilities;
  start(): Promise<void>;
  /** Wake a store-backed connector after an authenticated notification. */
  wake?(event?: unknown): void;
  /** Explicit parent action after an unpaired QR expires. Never called on boot. */
  retryPairing?(): Promise<void>;
  stop(logout?: boolean): Promise<void | { remoteRevoked: boolean; unlinkRequested?: boolean }>;
  groups(): Promise<ChatGroup[]>;
  groupPhoto?(group: string): Promise<import("../group-photos.js").GroupPhoto | undefined>;
  send(message: Outgoing): Promise<Incoming>;
  /** `beforeSend` runs immediately before provider submission and throws to stop it. */
  react(group: string, message: StoredMessage, emoji: string, beforeSend?: () => void): Promise<void>;
  edit(group: string, message: StoredMessage, text: string): Promise<void>;
  delete(group: string, message: StoredMessage): Promise<void>;
  /** The account's vote on a poll: the option names it selects ([] withdraws). `beforeSend`
   * runs immediately before provider submission and throws to stop it. */
  vote?(group: string, message: StoredMessage, options: string[], beforeSend?: () => void): Promise<void>;
  presence(group: string, active: boolean): Promise<void>;
  /** Read receipts for these messages. `beforeSend` runs immediately before each receipt is
   * submitted and throws to stop it (a switch, a pause or a revocation since the request). */
  read(group: string, messages: StoredMessage[], beforeSend?: () => void): Promise<void>;
  history(group: string, oldest: StoredMessage | undefined): Promise<string | void | { processed: number }>;
  historyAnchor?(group: string, message: StoredMessage): boolean;
  approved?(group: string): Promise<void>;
  /** Canonical private chat for a phone number (digits, optional +). Does not add it to the catalog. */
  lookupDirect?(phone: string): Promise<DirectLookup>;
  /** Members of a group who can be mentioned, by display name only; never the account itself.
   * `fresh` reads the membership from the provider now (a send), not from a recent copy. */
  members?(group: string, fresh?: boolean): Promise<ChatMember[]>;
  /** Forward a stored message of `from` to `to` under the new message `id`. `beforeSend` runs
   * immediately before provider submission and throws to stop it. A SendNotSubmittedError,
   * whenever thrown, proves that the provider did not send anything. */
  forward?(from: string, message: StoredMessage, to: string, id: string, beforeSend?: () => void): Promise<Incoming>;
}
export interface HistoryNotice {
  batchId?: string;
  admitted?: number;
  finished?: boolean;
  final?: boolean;
  groupId: string;
  phase: 'start' | 'end' | 'overload' | 'error';
  received: number;
  processed: number;
  history: boolean;
  requestId?: string;
}
