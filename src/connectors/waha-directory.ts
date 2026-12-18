import { z } from 'zod';
import { conversationKind } from '../conversation-id.js';
import type { ChatGroup, DirectLookup } from './types.js';
import type { WahaApi } from './waha-api.js';
import { bareId, displayName, localId } from './waha-message.js';

/** The placeholder the service replaces with a title it already holds. */
export const untitled = 'שיחה פרטית';
const chatRow = z.object({ id: z.string(), name: z.string().nullish(), conversationTimestamp: z.number().nullish() });
const contactRow = z.object({ id: z.string(), name: z.string().nullish(), pushname: z.string().nullish() });
const lidRow = z.object({ lid: z.string().nullish(), pn: z.string().nullish() });
const exists = z.object({ numberExists: z.boolean(), chatId: z.string().nullish(), pn: z.string().nullish() });

/** Bounds on the work of one catalog pass. */
export const directoryLimits = {
  page: 100,
  /** A quick pass reads the newest chats only; a full pass walks further back. */
  quickPages: 1,
  fullPages: 10,
  contactPage: 500,
  contactPages: 10,
  lidLookups: 20,
  mentionLookups: 8,
  fullEveryMs: 30 * 60_000,
  /** The address book is read for group members at most this often. */
  memberContactsEveryMs: 10 * 60_000,
  aliasTtlMs: 6 * 3600_000,
};

const user = (id: string) => id.split('@')[0];
const phoneTitle = (id?: string) => id?.endsWith('@s.whatsapp.net') ? '+' + user(id) : undefined;
const listed = (value: unknown, row: z.ZodTypeAny) =>
  z.array(z.unknown()).parse(value).flatMap((x) => { const r = row.safeParse(x); return r.success ? [r.data] : []; });

/** Private chats WAHA already holds, named from the address book, then the
 * push name, then the phone number. LID and phone-number identities of one
 * person are linked so that only one chat is offered, and an identity the
 * family already knows is always kept. */
export class WahaDirectory {
  /** Either identity of a person to the other, with when it was learnt (null: no partner). */
  private aliases = new Map<string, { other: string | null; at: number }>();
  private contacts = new Map<string, { name?: string; push?: string }>();
  private chatNames = new Map<string, string>();
  private announced = new Map<string, string>();
  private missing = new Map<string, number>();
  private nextFull = 0;
  private nextMemberContacts = 0;
  constructor(private api: WahaApi, private known: (id: string) => boolean) {}

  /** Learn a pairing announced by an authenticated message (Sender and SenderAlt). */
  link(a?: string | null, b?: string | null) {
    const x = a && bareId(localId(a)), y = b && bareId(localId(b));
    if (!x || !y || x === y || conversationKind(x) !== 'direct' || conversationKind(y) !== 'direct') return;
    if (x.endsWith('@lid') === y.endsWith('@lid')) return;
    const at = Date.now();
    this.aliases.set(x, { other: y, at });
    this.aliases.set(y, { other: x, at });
  }
  /** Remember a push name seen on a message, when nothing better is known. */
  seen(id: string, push?: string | null) {
    const name = displayName(push);
    if (!name || conversationKind(id) !== 'direct') return;
    const entry = this.contacts.get(id) ?? {};
    if (!entry.push) this.contacts.set(id, { ...entry, push: name });
  }
  alias(id: string) {
    return this.aliases.get(id)?.other ?? undefined;
  }
  /** The identity the family already knows for this person, if any. */
  knownAs(id: string) {
    if (this.known(id)) return id;
    const other = this.alias(id);
    return other && this.known(other) ? other : undefined;
  }
  same(a: string, b: string) {
    return a === b || this.alias(a) === b;
  }
  /** A name for display; never a phone number unless `phone` allows one. */
  name(id: string, phone = false): string | undefined {
    const ids = [id, this.alias(id)].filter((x): x is string => !!x);
    for (const pick of [(c?: { name?: string }) => c?.name, (c?: { push?: string }) => c?.push])
      for (const x of ids) { const found = pick(this.contacts.get(x)); if (found) return found; }
    for (const x of ids) { const found = this.chatNames.get(x); if (found) return found; }
    if (phone) return ids.map(phoneTitle).find(Boolean);
  }
  title(id: string) {
    return this.name(id, true) ?? untitled;
  }

  /** One catalog pass: chats changed since the last pass, bounded, without pictures. */
  async discover(): Promise<ChatGroup[]> {
    const full = Date.now() >= this.nextFull;
    const pages = full ? directoryLimits.fullPages : directoryLimits.quickPages;
    const chats: { id: string; time?: number }[] = [];
    for (let page = 0; page < pages; page++) {
      // The plain list never fetches profile pictures (only /chats/overview does).
      const rows = listed(await this.api.json('default/chats?limit=' + directoryLimits.page + '&offset=' +
        page * directoryLimits.page + '&sortBy=conversationTimestamp&sortOrder=desc'), chatRow) as z.infer<typeof chatRow>[];
      for (const row of rows) {
        const id = localId(row.id);
        if (conversationKind(id) !== 'direct') continue;
        const name = displayName(row.name);
        if (name) this.chatNames.set(id, name);
        chats.push({ id, time: row.conversationTimestamp ? row.conversationTimestamp * 1000 : undefined });
      }
      if (rows.length < directoryLimits.page) break;
    }
    await this.resolveLids(chats.map((c) => c.id));
    if (full) {
      await this.loadContacts(new Set(chats.flatMap((c) => [c.id, this.alias(c.id) ?? c.id])));
      this.nextFull = Date.now() + directoryLimits.fullEveryMs;
    }
    const out = new Map<string, ChatGroup>();
    for (const chat of chats) {
      const id = this.knownAs(chat.id) ?? this.preferredId(chat.id);
      if (out.has(id)) continue;
      out.set(id, { id, title: this.title(id), kind: 'direct', lastMessageTime: chat.time });
    }
    // Only offer what is new or renamed; the catalog keeps the rest.
    return [...out.values()].filter((c) => {
      if (this.announced.get(c.id) === c.title && this.known(c.id)) return false;
      this.announced.set(c.id, c.title);
      if (this.announced.size > 5000) this.announced.delete(this.announced.keys().next().value!);
      return true;
    });
  }
  /** A new chat is offered under its phone number when that is known. */
  preferredId(id: string) {
    const other = this.alias(id);
    return id.endsWith('@lid') && other ? other : id;
  }
  /** Pair LIDs with phone numbers through WAHA's own mapping (bounded, cached). */
  async resolveLids(ids: string[]) {
    let budget = directoryLimits.lidLookups;
    for (const id of ids) {
      if (!id.endsWith('@lid') || budget <= 0) continue;
      const cached = this.aliases.get(id);
      if (cached && Date.now() - cached.at < directoryLimits.aliasTtlMs) continue;
      budget--;
      const found = lidRow.parse(await this.api.json('default/lids/' + encodeURIComponent(id)));
      if (found.pn) this.link(id, found.pn);
      else this.aliases.set(id, { other: null, at: Date.now() });
    }
  }
  /** Address-book names, kept only for chats that exist: contacts alone never become chats. */
  private async loadContacts(wanted: Set<string>) {
    for (let page = 0; page < directoryLimits.contactPages; page++) {
      const rows = listed(await this.api.json('contacts/all?session=default&sortBy=id&limit=' + directoryLimits.contactPage +
        '&offset=' + page * directoryLimits.contactPage), contactRow) as z.infer<typeof contactRow>[];
      for (const row of rows) {
        const id = localId(row.id);
        if (!wanted.has(id)) continue;
        const name = displayName(row.name), push = displayName(row.pushname);
        if (name || push) this.contacts.set(id, { name, push: push ?? this.contacts.get(id)?.push });
      }
      if (rows.length < directoryLimits.contactPage) break;
    }
  }

  /** Names for group members (mention suggestions): one bounded address-book read, at most every
   * few minutes and only while someone has no name, then the per-account lookups of resolve(). */
  async names(ids: string[]) {
    const unnamed = ids.filter((id) => !this.name(id));
    if (!unnamed.length) return;
    if (Date.now() >= this.nextMemberContacts) {
      this.nextMemberContacts = Date.now() + directoryLimits.memberContactsEveryMs;
      await this.loadContacts(new Set(unnamed.flatMap((id) => [id, this.alias(id) ?? id])));
    }
    await this.resolve(unnamed.filter((id) => !this.name(id)));
  }
  /** Look up address-book names of a few accounts on demand (mentions); misses are remembered. */
  async resolve(ids: string[]) {
    let budget = directoryLimits.mentionLookups;
    for (const id of ids) {
      const candidates = [id, this.alias(id)].filter((x): x is string => !!x);
      if (candidates.some((x) => this.contacts.get(x)?.name)) continue;
      for (const x of candidates) {
        const missed = this.missing.get(x);
        if (budget <= 0 || missed && Date.now() - missed < directoryLimits.aliasTtlMs) continue;
        budget--;
        const found = contactRow.safeParse(await this.api.json('contacts?session=default&contactId=' + encodeURIComponent(x)).catch(() => null));
        const name = found.success ? displayName(found.data.name) : undefined;
        const push = (found.success ? displayName(found.data.pushname) : undefined) ?? this.contacts.get(x)?.push;
        if (name || push) this.contacts.set(x, { name, push });
        if (name) break;
        this.missing.set(x, Date.now());
        if (this.missing.size > 5000) this.missing.delete(this.missing.keys().next().value!);
      }
    }
  }
  /** WAHA's check-exists is a WhatsApp directory query: no message reaches the number. */
  async lookup(phone: string): Promise<DirectLookup> {
    const digits = phone.replace(/[\s().-]/g, '').replace(/^\+/, '');
    if (!/^[1-9][0-9]{5,14}$/.test(digits)) throw new Error('Invalid phone number');
    const found = exists.parse(await this.api.json('contacts/check-exists?session=default&phone=' + digits));
    if (!found.numberExists) return { exists: false };
    const chat = found.chatId ? bareId(localId(found.chatId)) : undefined;
    const pn = found.pn ? bareId(localId(found.pn)) : chat?.endsWith('@s.whatsapp.net') ? chat : undefined;
    if (chat && pn) this.link(chat, pn);
    const id = [chat, pn].map((x) => x && this.knownAs(x)).find(Boolean) ?? pn ?? chat;
    if (!id || conversationKind(id) !== 'direct') return { exists: false };
    return { exists: true, id, title: this.title(id) };
  }
}
