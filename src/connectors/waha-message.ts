import { z } from 'zod';
import { conversationKind } from '../conversation-id.js';
import { restrictedContent } from './message-retention.js';
import { reactionTime } from './message-updates.js';
import type { Incoming } from './types.js';

export const providerId = (id: string) => id.replace(/@s\.whatsapp\.net$/, '@c.us');
const localId = (id: string) => id.replace(/@c\.us$/, '@s.whatsapp.net');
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
  media: z.object({ url: z.string().nullish() }).nullish(),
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
const mediaTypes = ['image', 'video', 'document', 'audio', 'sticker'] as const;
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
    status: row.fromMe ? (row.ack === 3 ? 'read' : row.ack === 2 ? 'delivered' : 'sent') : 'sent',
    kind: 'unsupported',
    text: 'סוג ההודעה אינו נתמך',
  };
  if (temporary(d)) return { ...msg, restricted: true };
  const body = d.Message;
  const replyId = row.replyTo?.id ?? undefined;
  for (const kind of mediaTypes) {
    const file = z
      .object({ mimetype: z.string(), fileName: z.string().nullish() })
      .safeParse(body[kind + 'Message']);
    if (file.success)
      return {
        ...msg,
        kind,
        text: row.body ?? '',
        mime: file.data.mimetype,
        filename: file.data.fileName ?? undefined,
        replyId,
      };
  }
  const poll = z
    .object({ name: z.string(), options: z.array(z.object({ optionName: z.string() })) })
    .safeParse(body.pollCreationMessage ?? body.pollCreationMessageV2 ?? body.pollCreationMessageV3);
  if (poll.success)
    return {
      ...msg,
      kind: 'poll',
      text: poll.data.name,
      poll: { options: poll.data.options.map((o) => o.optionName) },
    };
  if (body.protocolMessage || body.reactionMessage || body.pollUpdateMessage) return;
  if (row.body) return { ...msg, kind: 'text', text: row.body, replyId };
  return msg;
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
const bareId = (id?: string | null) => id?.replace(/(?:\.\d+)?(?::\d+)?@/, '@') || undefined;
export function sameAuthor(a: Envelope['_data']['Info'], b: Envelope['_data']['Info']) {
  if (a.IsFromMe && b.IsFromMe) return true;
  const ids = [bareId(a.Sender), bareId(a.SenderAlt)].filter(Boolean);
  return ids.includes(bareId(b.Sender)) || ids.includes(bareId(b.SenderAlt) ?? '');
}
