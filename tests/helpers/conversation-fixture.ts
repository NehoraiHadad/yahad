/** A synthetic family for browser checks of the conversation: every /api route the child
 * chat calls is stubbed in the page (no server, no WhatsApp), and EventSource is replaced
 * by one the test drives with `emit`. Names and text are invented. */
import { deflateSync } from 'node:zlib';
import type { Page, Route } from 'playwright-core';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
};
/** A small PNG with a diagonal two-colour split, so tiles are visibly different. */
export function png(w: number, h: number, a: [number, number, number], b: [number, number, number]): Buffer {
  const rows: Buffer[] = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) row.set(x / w + y / h > 1 ? b : a, 1 + x * 3);
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const palette: [number, number, number][][] = [
  [[157, 187, 139], [122, 168, 140]], [[200, 160, 140], [232, 212, 196]], [[110, 118, 128], [150, 160, 172]],
  [[188, 204, 214], [160, 190, 150]], [[220, 196, 150], [180, 140, 110]], [[150, 170, 200], [200, 210, 230]],
];

type Msg = Record<string, unknown> & { id: string; time: number };
const day = 86_400_000;
export function fixtureMessages(now = Date.now()) {
  const today = new Date(now); today.setHours(9, 0, 0, 0);
  const t0 = today.getTime(), y0 = t0 - day;
  let n = 0;
  const m = (over: Partial<Msg>): Msg => ({
    id: 'm' + String(++n).padStart(3, '0'), groupId: 'g-family', sender: 'נועה', fromMe: false, kind: 'text', text: '',
    status: 'read', reactions: [], time: 0, ...over,
  });
  const older: Msg[] = [
    m({ time: y0 - 3 * 3600_000, text: 'מי מביאה את המפה לטיול? 🗺️' }),
    m({ time: y0 - 3 * 3600_000 + 60_000, sender: 'אני', fromMe: true, text: 'אני! וגם פנס, למקרה שנחזור מאוחר', authorUserId: 'child-1' }),
    ...Array.from({ length: 10 }, (_, i) => m({ time: y0 - 2 * 3600_000 + i * 60_000, sender: i % 2 ? 'דני' : 'נועה', text: `הודעה ישנה מספר ${i + 1} לבדיקה` })),
  ];
  const quoted = older[0];
  const latest: Msg[] = [
    m({ time: y0 + 2 * 3600_000, sender: 'סבתא', text: 'בוקר טוב לכולם 🌸' }),
    m({ time: y0 + 2 * 3600_000 + 30_000, sender: 'סבתא', text: 'מי בא בשבת?' }),
    m({ time: y0 + 2 * 3600_000 + 90_000, sender: 'אני', fromMe: true, text: 'אנחנו!', status: 'read', authorUserId: 'child-1', reactions: [{ emoji: '💚', count: 2, mine: false }] }),
    m({ time: y0 + 5 * 3600_000, sender: 'דני', kind: 'image', text: '', mediaId: 'img1' }),
    m({ time: y0 + 5 * 3600_000 + 5000, sender: 'דני', kind: 'image', text: '', mediaId: 'img2' }),
    m({ time: y0 + 5 * 3600_000 + 9000, sender: 'דני', kind: 'image', text: '', mediaId: 'img3' }),
    m({ time: y0 + 5 * 3600_000 + 12000, sender: 'דני', kind: 'image', text: '', mediaId: 'img4' }),
    m({ time: y0 + 5 * 3600_000 + 15000, sender: 'דני', kind: 'image', text: '', mediaId: 'img5' }),
    m({ time: y0 + 5 * 3600_000 + 60_000, sender: 'דני', kind: 'image', text: 'מהטיול של השנה שעברה 🌿', mediaId: 'img6' }),
    m({ time: y0 + 6 * 3600_000, sender: 'דני', kind: 'video', text: '' }),
    m({ time: y0 + 6 * 3600_000 + 60_000, sender: 'דני', kind: 'document', text: '', mediaId: 'doc1', filename: 'רשימת ציוד.pdf' }),
    m({ time: y0 + 7 * 3600_000, sender: 'נועה', text: 'ההודעה הזאת נמחקה', deleted: true }),
    m({ time: t0 + 3600_000, sender: 'אני', fromMe: true, text: 'נתראה בשבת', status: 'sent', authorUserId: 'child-1', edited: true }),
    m({ time: t0 + 2 * 3600_000, sender: 'סבתא', text: '@נועה תביאי את העוגה?', mentions: [{ start: 0, length: 5, name: 'נועה' }] }),
    m({ time: t0 + 2 * 3600_000 + 60_000, sender: 'נועה', text: 'זה המסלול: https://example.org/trail\nמישהי יודעת אם צריך כובע?', reply: { id: quoted.id, text: String(quoted.text), sender: 'נועה' } }),
    m({ time: t0 + 2 * 3600_000 + 90_000, sender: 'נועה', text: 'וגם קרם הגנה ☀️' }),
    m({ time: t0 + 3 * 3600_000, sender: 'אני', fromMe: true, text: 'כן! השמש חזקה שם', status: 'failed', retrySafe: true, clientId: '00000000-0000-4000-8000-000000000001', authorUserId: 'child-1' }),
    m({ time: t0 + 3 * 3600_000 + 30_000, sender: 'אני', fromMe: true, text: 'ואני מביאה מים', status: 'unknown', authorUserId: 'child-1' }),
  ];
  return { older, latest };
}

export type Fixture = {
  role: 'child' | 'parent';
  groups: Record<string, unknown>[];
  older: Msg[];
  latest: Msg[];
  /** When set, /groups waits for it (to see what is shown before the server answers). */
  groupsGate: Promise<void> | null;
  /** Held media answers (by media id), for pictures that load after the chat opened. */
  mediaGate?: Promise<void> | null;
  showParent: 'ok' | 'refused';
  calls: string[];
  posts: { path: string; body: unknown }[];
};

export const defaultGroups = () => [
  { id: 'g-family', title: 'המשפחה שלנו', canRead: true, kind: 'group', unreadCount: 4 },
  { id: 'g-trip', title: 'יוצאות לטייל', canRead: true, kind: 'group', unreadCount: 0 },
  { id: 'd-grandma', title: 'סבתא', canRead: true, kind: 'direct', unreadCount: 0 },
];

export function makeFixture(over: Partial<Fixture> = {}): Fixture {
  const { older, latest } = fixtureMessages();
  return { role: 'child', groups: defaultGroups(), older, latest, groupsGate: null, showParent: 'ok', calls: [], posts: [], ...over };
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Installs the stubs and the fake EventSource. Call before page.goto. */
export async function installConversationStub(page: Page, f: Fixture) {
  // A string, not a function: tsx would wrap a function's classes in helpers the page lacks.
  await page.addInitScript({ content: `
    window.__streams = [];
    class FakeEventSource extends EventTarget {
      constructor(url) {
        super(); this.url = url; this.readyState = 1; this.onerror = null;
        window.__streams.push(this);
        setTimeout(() => this.dispatchEvent(new MessageEvent('ready', { data: '{}' })), 0);
      }
      close() { this.readyState = 2; }
    }
    window.EventSource = FakeEventSource;
    window.__emit = (type, data) => window.__streams[window.__streams.length - 1]?.dispatchEvent(
      new MessageEvent(type, { data: typeof data === 'string' ? data : JSON.stringify(data) }));
    localStorage.removeItem('yachad-locked');
  ` });
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url()), path = url.pathname.slice(4), method = route.request().method();
    f.calls.push(`${method} ${path}${url.search}`);
    if (method !== 'GET') { try { f.posts.push({ path, body: route.request().postDataJSON() }); } catch { f.posts.push({ path, body: null }); } }
    const child = f.role === 'child';
    if (path === '/me') return json(route, {
      user: child ? { id: 'child-1', familyId: 'fam', role: 'child', name: 'נועה' } : { id: 'parent-1', familyId: 'fam', role: 'parent', name: 'אמא' },
      csrf: 'synthetic-csrf', connector: 'mock', connection: 'connected', idleMs: null, maxMedia: 16 * 1024 * 1024,
      capabilities: { reply: true, reactions: true, edit: true, delete: true, read: true, receipts: true, typing: true, image: true, video: true, document: true, sticker: true, audio: true, historyRequest: true, editWindowMs: 15 * 60_000 },
    });
    if (path === '/usage/open') return json(route, { tab: 'synthetic-tab' });
    if (path === '/usage/heartbeat') { const now = Date.now(); return json(route, { leaseUntil: now + 60_000, serverNow: now, idleMs: 600_000, exhausted: false, minutes: null, remainingMs: null, timezoneConfirmed: true }); }
    if (path === '/groups') { if (f.groupsGate) await f.groupsGate; return json(route, f.groups); }
    if (path === '/parent/overview') return json(route, { children: [], grants: [], groups: f.groups });
    let match = /^\/groups\/([^/]+)\/messages$/.exec(path);
    if (match && method === 'GET') {
      if (!f.groups.some((g) => g.id === decodeURIComponent(match![1]) && g.canRead)) return json(route, { error: 'GROUP_DENIED' }, 403);
      if (decodeURIComponent(match[1]) !== 'g-family') return json(route, { messages: [], cursor: null });
      return url.searchParams.get('cursor') ? json(route, { messages: f.older, cursor: null }) : json(route, { messages: f.latest, cursor: 'page-2' });
    }
    match = /^\/groups\/([^/]+)\/search$/.exec(path);
    if (match) { const q = url.searchParams.get('q') ?? ''; return json(route, { messages: [...f.older, ...f.latest].filter((x) => String(x.text).includes(q) && !x.deleted) }); }
    match = /^\/groups\/([^/]+)\/media\/([^/]+)$/.exec(path);
    if (match) {
      const i = Number(match[2].replace(/\D/g, '')) || 0;
      if (f.mediaGate) await f.mediaGate;
      if (match[2].startsWith('doc')) return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from('synthetic') });
      return route.fulfill({ status: 200, contentType: 'image/png', body: png(i % 2 ? 320 : 240, 240, palette[i % 6][0], palette[i % 6][1]) });
    }
    if (/\/history$/.test(path)) return json(route, { phase: 'partial', totalStored: f.older.length + f.latest.length, stored: 0, processed: 0, received: 0, correlated: false, requestStored: 0, requestable: true, incomplete: false });
    if (/\/show-parent$/.test(path)) return f.showParent === 'ok' ? json(route, { ok: true }) : json(route, { error: 'NOT_FOUND' }, 404);
    if (/\/photo$/.test(path)) return route.fulfill({ status: 404, body: '' });
    if (method !== 'GET') return json(route, { ok: true });
    return json(route, {});
  });
}

export const emit = (page: Page, type: string, data: unknown) =>
  page.evaluate(`window.__emit(${JSON.stringify(type)}, ${JSON.stringify(typeof data === 'string' ? data : JSON.stringify(data))})`);
