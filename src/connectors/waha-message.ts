import { z } from 'zod';
import { conversationKind } from '../conversation-id.js';
import { restrictedContent } from './message-retention.js';
import { reactionTime } from './message-updates.js';
import { normalizeInteractive } from './interactive-content.js';
import { normalizeSharedContent } from './shared-content.js';
import type { Incoming, Mention } from './types.js';
import { unnamedMention } from '../mentions.js';
import type { ProviderPollVote } from '../polls/types.js';

export const providerId = (id: string) => id.replace(/@s\.whatsapp\.net$/, '@c.us');
export const localId = (id: string) => id.replace(/@c\.us$/, '@s.whatsapp.net');
const content = z.record(z.string(), z.unknown());
export const envelope = z.object({
  id: z.string(),
  timestamp: z.number().int().positive(),
  from: z.string(),
  fromMe: z.boolean(),
  body: z.string().nullish(),
  participant: z.string().nullish(),
  ack: z.number().nullish(),
  replyTo: z.object({ id: z.string().nullish() }).nullish(),
  media: z.object({ url: z.string().nullish(), error: z.unknown().optional() }).nullish(),
  _data: z.object({
    Info: z.object({ ID: z.string().min(1).max(180), Chat: z.string(), PushName: z.string().nullish(),
      Sender: z.string().nullish(), SenderAlt: z.string().nullish(), IsFromMe: z.boolean().optional() }),
    Message: content,
    RawMessage: content.nullish(),
    IsEphemeral: z.boolean().optional(),
    IsViewOnce: z.boolean().optional(),
    IsViewOnceV2: z.boolean().optional(),
    IsViewOnceV2Extension: z.boolean().optional(),
  }),
});
export type Envelope = z.infer<typeof envelope>;
const temporary = (d: Envelope['_data']) =>
  !!(d.IsEphemeral || d.IsViewOnce || d.IsViewOnceV2 || d.IsViewOnceV2Extension) ||
  restrictedContent(d.Message) || restrictedContent(d.RawMessage);
/** Album photos and captioned files arrive inside a container. Every field here is
 * also inspected by restrictedContent, so unwrapping cannot hide a temporary message. */
const containers = ['associatedChildMessage', 'documentWithCaptionMessage', 'editedMessage', 'groupStatusMessage', 'groupStatusMessageV2'];
const container = z.object({ message: content });
function unwrap(body: Envelope['_data']['Message']) {
  for (let depth = 0; depth < 8; depth++) {
    const inner = containers.map((field) => container.safeParse(body[field])).find((x) => x.success);
    if (!inner?.success) break;
    body = inner.data.message;
  }
  return body;
}
/** whatsmeow encodes uint64 as a JSON number; protojson would use a string. */
const length = z.union([z.number().int().nonnegative(), z.string().regex(/^[0-9]{1,15}$/).transform(Number)]);
/** The size the sender declared for the file, if any. */
export function declaredSize(row: Envelope) {
  const body = unwrap(row._data.Message);
  for (const [field] of mediaTypes) {
    const file = z.object({ fileLength: length }).safeParse(body[field + 'Message']);
    if (file.success) return file.data.fileLength;
  }
}
/** Accounts mentioned in a message. GOWS keeps whatsmeow's Go JSON names
 * (`stanzaID`, `remoteJID`, `mentionedJID`), not protobuf's `mentionedJid`. */
export function mentionedIds(row: Envelope) {
  const body = unwrap(row._data.Message);
  const ids = new Set<string>();
  for (const value of Object.values(body)) {
    const context = z.object({ contextInfo: z.object({ mentionedJID: z.array(z.string()) }) }).safeParse(value);
    if (context.success) for (const id of context.data.contextInfo.mentionedJID.slice(0, 32)) ids.add(id);
  }
  return [...ids].map((id) => bareId(localId(id))!).filter((id) => conversationKind(id) === 'direct');
}
/** whatsmeow's ContextInfo `IsForwarded` (Go JSON name `isForwarded`), on any content of the message. */
function forwardedContent(body: Envelope['_data']['Message']) {
  return Object.values(body).some((value) =>
    z.object({ contextInfo: z.object({ isForwarded: z.literal(true) }) }).safeParse(value).success);
}
const mediaTypes = [['image', 'image'], ['video', 'video'], ['ptv', 'video'], ['document', 'document'],
  ['audio', 'audio'], ['sticker', 'sticker']] as const;
export function incoming(row: Envelope): Incoming | undefined {
  const d = row._data,
    groupId = localId(d.Info.Chat),
    id = d.Info.ID;
  if (
    !conversationKind(groupId) ||
    localId(row.from) !== groupId ||
    !(
      row.id === row.fromMe + '_' + row.from + '_' + id ||
      row.id.startsWith(row.fromMe + '_' + row.from + '_' + id + '_')
    )
  )
    return;
  const msg: Incoming = {
    id,
    groupId,
    fromMe: row.fromMe,
    time: row.timestamp * 1000,
    sender: row.fromMe ? 'אני' : d.Info.PushName || row.participant || row.from,
    // A group's single status does not say that every member received the message.
    status: row.fromMe && conversationKind(groupId) === 'direct' ? receiptLevel(row.ack) ?? 'sent' : 'sent',
    kind: 'unsupported',
    text: 'סוג ההודעה אינו נתמך',
  };
  if (temporary(d)) return { ...msg, restricted: true };
  const body = unwrap(d.Message);
  if (forwardedContent(body)) msg.forwarded = true;
  // Only announces how many photos follow; each arrives as its own message.
  if (body.albumMessage) return;
  const replyId = row.replyTo?.id ?? undefined;
  for (const [field, kind] of mediaTypes) {
    const file = z
      .object({ mimetype: z.string(), fileName: z.string().nullish(), caption: z.string().nullish() })
      .safeParse(body[field + 'Message']);
    if (file.success)
      return {
        ...msg,
        kind,
        text: row.body || file.data.caption || (field === 'ptv' ? 'הודעת וידאו עגולה' : ''),
        mime: file.data.mimetype,
        filename: file.data.fileName ?? undefined,
        replyId,
      };
  }
  const poll = z
    .object({ name: z.string(), options: z.array(z.object({ optionName: z.string() })),
      selectableOptionsCount: z.number().int().nonnegative().nullish() })
    .safeParse(body.pollCreationMessage ?? body.pollCreationMessageV2 ?? body.pollCreationMessageV3);
  if (poll.success)
    return {
      ...msg,
      kind: 'poll',
      text: poll.data.name,
      poll: { options: poll.data.options.map((o) => o.optionName) },
      // GOWS decrypts every vote itself (poll.vote), so no secret or creator is kept.
      // A count of 0 means any number of options.
      pollContext: { source: 'provider', creators: [],
        selectable: poll.data.selectableOptionsCount || poll.data.options.length },
    };
  if (body.protocolMessage || body.reactionMessage || body.pollUpdateMessage) return;
  const shared = normalizeSharedContent(body);
  if (shared) return { ...msg, ...shared };
  if (row.body) return { ...msg, kind: 'text', text: row.body, replyId };
  return { ...msg, ...normalizeInteractive(body) };
}

const receiptLevel = (ack?: number | null) => (ack ?? 0) >= 3 ? 'read' as const : ack === 2 ? 'delivered' as const : undefined;

/** Someone else's delivery or read receipt for a message we sent. */
export const receiptEvents = ['message.ack', 'message.ack.group'] as const;
const receiptEvent = z.object({ event: z.enum(receiptEvents), payload: z.object({
  id: z.string(), fromMe: z.literal(true), ack: z.number(),
  _data: z.object({ Chat: z.string(), Sender: z.string(), SenderAlt: z.string().nullish() }),
}) });
export function messageReceipt(value: unknown) {
  const parsed = receiptEvent.safeParse(value);
  if (!parsed.success) return;
  const { id, ack, _data: d } = parsed.data.payload, level = receiptLevel(ack), target = id.split('_')[2];
  const chat = bareId(d.Chat), users = [bareId(d.Sender), bareId(d.SenderAlt)].filter((x) => x !== undefined);
  if (!level || !target || !chat) return;
  // A private chat may be stored under either identity of the same person.
  const chats = [...new Set([chat, ...(conversationKind(chat) === 'direct' ? users : [])])].filter((x) => conversationKind(x));
  return { id: target, level, chats, users };
}

/** Votes on a poll. GOWS decrypts each vote and names the selected options; a vote it
 * cannot read comes as `poll.vote.failed` without them (gows-plus v1.0.50 message_polls.go:
 * `Votes *[]string` is nil on failure, an empty list for a withdrawn vote). WAHA does
 * not list votes in its message pages, so these events are their only source. */
export const pollVoteEvents = ['poll.vote', 'poll.vote.failed'] as const;
const pollVoteEvent = z.object({ event: z.enum(pollVoteEvents), payload: z.object({
  vote: z.object({ selectedOptions: z.array(z.string()).nullish() }),
  _data: z.object({
    Info: z.object({ ID: z.string().min(1).max(180), Chat: z.string(), Sender: z.string().nullish(),
      SenderAlt: z.string().nullish(), IsFromMe: z.boolean().optional() }),
    Message: z.object({ pollUpdateMessage: z.object({
      pollCreationMessageKey: z.object({ ID: z.string().min(1).max(180) }),
      senderTimestampMS: z.union([z.number().int().positive(), z.string().regex(/^[0-9]{1,16}$/).transform(Number)]),
    }) }),
  }),
}) });
/** The vote and the chat it belongs to. The voter is the family account ('self') or
 * the provider's identities of the person (PN and/or LID), never more. */
export function pollVote(value: unknown): { chat: string; vote: ProviderPollVote } | undefined {
  const parsed = pollVoteEvent.safeParse(value);
  if (!parsed.success) return;
  const { event, payload } = parsed.data, d = payload._data, chat = localId(d.Info.Chat);
  if (!conversationKind(chat)) return;
  const update = d.Message.pollUpdateMessage;
  const ids = [...new Set([d.Info.Sender, d.Info.SenderAlt].map((id) => bareId(id ? localId(id) : id))
    .filter((id): id is string => !!id && /^\d{1,64}@(lid|s\.whatsapp\.net)$/.test(id)))];
  const voters = d.Info.IsFromMe ? ['self'] : ids;
  if (!voters.length || new Set(voters.map((id) => id.split('@')[1])).size !== voters.length) return;
  const selected = event === 'poll.vote' ? payload.vote.selectedOptions : null;
  if (event === 'poll.vote' && !Array.isArray(selected)) return;
  return { chat, vote: { target: update.pollCreationMessageKey.ID, id: d.Info.ID, time: update.senderTimestampMS,
    voters, selected: selected ?? null } };
}

/** Changes to an existing message. WAHA leaves them out of its message pages,
 * so the authenticated local event is their only source. */
export const changeEvents = ['message.revoked', 'message.edited', 'message.reaction'] as const;
const messageId = z.string().min(1).max(180);
const changed = z.object({ _data: envelope.shape._data });
const change = z.discriminatedUnion('event', [
  z.object({ event: z.literal('message.revoked'), payload: changed.extend({ revokedMessageId: messageId }) }),
  z.object({ event: z.literal('message.edited'), payload: changed.extend({
    editedMessageId: messageId, body: z.string().min(1), timestamp: z.number().int().positive() }) }),
  z.object({ event: z.literal('message.reaction'), payload: changed.extend({
    timestamp: z.number().int().positive(), participant: z.string().nullish() }) }),
]);
const reactionContent = z.object({
  key: z.object({ ID: messageId }),
  text: z.string().max(64).nullish(),
  senderTimestampMS: z.union([z.string(), z.number()]).nullish(),
});
export function messageChange(value: unknown): { message: Incoming; author: Envelope['_data']['Info'] } | undefined {
  const parsed = change.safeParse(value);
  if (!parsed.success) return;
  const { event, payload } = parsed.data, d = payload._data, groupId = localId(d.Info.Chat);
  if (!conversationKind(groupId)) return;
  const fromMe = !!d.Info.IsFromMe;
  const message: Incoming = {
    id: d.Info.ID, groupId, fromMe, sender: fromMe ? 'אני' : d.Info.PushName || 'משתתף/ת',
    time: Date.now(), kind: 'text', text: '',
  };
  if (event === 'message.revoked') return { author: d.Info, message: { ...message, id: payload.revokedMessageId, deleted: true } };
  const time = payload.timestamp * 1000;
  if (event === 'message.edited') {
    if (temporary(d)) return;
    return { author: d.Info, message: { ...message, id: payload.editedMessageId, text: payload.body, edited: true, time, editTime: time } };
  }
  const reaction = reactionContent.safeParse(d.Message.reactionMessage);
  if (!reaction.success) return;
  // The same person must keep one key whichever identity an event leads with.
  const ids = [bareId(d.Info.Sender), bareId(d.Info.SenderAlt)];
  const actor = fromMe ? 'self' : ids.find((id) => id?.endsWith('@lid')) || ids.find(Boolean) || payload.participant || groupId;
  return { author: d.Info, message: { ...message, time, reaction: { target: reaction.data.key.ID, actor,
    emoji: reaction.data.text || '', time: reactionTime(reaction.data.senderTimestampMS, time) } } };
}
/** One person may appear under a phone number or a LID, with or without a device suffix. */
export const bareId = (id?: string | null) => id?.replace(/(?:\.\d+)?(?::\d+)?@/, '@') || undefined;
export function sameAuthor(a: Envelope['_data']['Info'], b: Envelope['_data']['Info']) {
  if (a.IsFromMe && b.IsFromMe) return true;
  const ids = [bareId(a.Sender), bareId(a.SenderAlt)].filter(Boolean);
  return ids.includes(bareId(b.Sender)) || ids.includes(bareId(b.SenderAlt) ?? '');
}

/** A display name fit to replace a mention: never a number, so a mention cannot
 * reveal a phone number that the text did not already contain. */
export function displayName(name?: string | null) {
  const clean = name?.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 64);
  if (!clean || /^[+\d\s().-]*$/.test(clean) || clean.includes('@')) return;
  return clean;
}
/** The text and mention list WhatsApp expects: each `@name` range becomes `@<user part of the ID>`,
 * and each ID is given in WAHA's form (`<number>@c.us`, or `<lid>@lid` as it is). */
export function wireMentions(text: string, mentions: { start: number; length: number; id: string }[]) {
  let out = '', last = 0;
  const ids: string[] = [];
  for (const m of [...mentions].sort((a, b) => a.start - b.start)) {
    const user = m.id.split('@')[0];
    if (m.start < last || !/^[0-9]{1,32}$/.test(user)) throw new Error('Invalid mention');
    out += text.slice(last, m.start) + '@' + user;
    last = m.start + m.length;
    const id = providerId(m.id);
    if (!ids.includes(id)) ids.push(id);
  }
  return { text: out + text.slice(last), ids };
}
/** How a mention of the family's own account reads: the account is "me" to whoever uses it. */
export const selfMentionName = 'אני';
/** Replace `@<user>` tokens of mentioned accounts with `@<name>`. One without a usable name reads
 * `@משתתף/ת` (unnamedMention), so a number never shows. The account itself (`self`) reads `@אני`
 * and is flagged. */
export function resolveMentions(text: string, ids: string[], name: (id: string) => string | undefined, self: (id: string) => boolean = () => false) {
  const names = new Map<string, { name: string; self: boolean }>();
  for (const id of ids) {
    const user = id.split('@')[0], mine = self(id), found = mine ? selfMentionName : displayName(name(id)) ?? unnamedMention;
    if (/^[0-9]+$/.test(user) && !names.has(user)) names.set(user, { name: found, self: mine });
  }
  if (!names.size) return { text };
  const mentions: Mention[] = [];
  let out = '', last = 0;
  for (const match of text.matchAll(/@([0-9]{1,32})(?![0-9])/g)) {
    const shown = names.get(match[1]);
    if (!shown) continue;
    out += text.slice(last, match.index);
    mentions.push({ start: out.length, length: shown.name.length + 1, name: shown.name, ...(shown.self ? { self: true as const } : {}) });
    out += '@' + shown.name;
    last = match.index + match[0].length;
  }
  return mentions.length ? { text: out + text.slice(last), mentions } : { text };
}

/** Typing in a chat (GOWS `presence.update`: whatsmeow ChatPresence, and Presence for
 * online/offline). One event names one chat and, from GOWS, one participant. */
export const presenceEvents = ['presence.update'] as const;
const presenceEvent = z.object({ event: z.literal('presence.update'), payload: z.object({
  id: z.string().min(1).max(180),
  presences: z.array(z.object({ participant: z.string().max(180).nullish(), lastKnownPresence: z.string().nullish() })).max(256).nullish(),
}) });
/** `active` is true while a participant types or records, false once they pause or go
 * offline. "online" says nothing about typing and is left out. */
export function chatPresence(value: unknown): { chat: string; updates: { participant: string; active: boolean }[] } | undefined {
  const parsed = presenceEvent.safeParse(value);
  if (!parsed.success) return;
  const chat = bareId(localId(parsed.data.payload.id));
  if (!chat || !conversationKind(chat)) return;
  const updates: { participant: string; active: boolean }[] = [];
  for (const p of parsed.data.payload.presences ?? []) {
    const participant = bareId(localId(p.participant ?? ''));
    const state = p.lastKnownPresence;
    if (!participant || conversationKind(participant) !== 'direct') continue;
    if (state === 'typing' || state === 'recording') updates.push({ participant, active: true });
    else if (state === 'paused' || state === 'offline') updates.push({ participant, active: false });
  }
  return { chat, updates };
}
