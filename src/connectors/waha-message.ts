import { z } from 'zod';
import { conversationKind } from '../conversation-id.js';
import { restrictedContent } from './message-retention.js';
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
    Info: z.object({ ID: z.string().min(1).max(180), Chat: z.string(), PushName: z.string().nullish() }),
    Message: content,
    RawMessage: content.nullish(),
    IsEphemeral: z.boolean().optional(),
    IsViewOnce: z.boolean().optional(),
    IsViewOnceV2: z.boolean().optional(),
    IsViewOnceV2Extension: z.boolean().optional(),
  }),
});
export type Envelope = z.infer<typeof envelope>;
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
  if (
    d.IsEphemeral ||
    d.IsViewOnce ||
    d.IsViewOnceV2 ||
    d.IsViewOnceV2Extension ||
    restrictedContent(d.Message) ||
    restrictedContent(d.RawMessage)
  )
    return { ...msg, restricted: true };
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
