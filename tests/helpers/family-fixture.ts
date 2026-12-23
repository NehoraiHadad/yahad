import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Config } from '../../src/config.js';
import { Store } from '../../src/store.js';
import { createApp } from '../../src/server.js';
import { MockConnector, mockGroups } from '../../src/connectors/mock.js';
import type { ModelManager } from '../../src/safety/model/manager.js';
import type { Incoming } from '../../src/connectors/types.js';

// Synthetic families, numbers and chats only. Never contacts WhatsApp.
export class QuietMock extends MockConnector {
  override async approved() {}
}
export const [granted, shared, ungranted] = mockGroups.map(g => g.id);

export async function familyFixture(options: { dir?: string; keep?: boolean; masterKey?: Buffer; model?: ModelManager; reports?: typeof fetch; ai?: import('../../src/ai/service.js').AiOptions } = {}) {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'yahad-family-'));
  const config: Config = { dataDir: dir, masterKey: options.masterKey ?? randomBytes(32), connector: 'mock', realAllowed: false,
    host: '127.0.0.1', port: 3000, origin: 'http://localhost:3000', secureCookie: false,
    maxMedia: 1024 ** 2, maxStorage: 64 * 1024 ** 2, childIdleMs: 900000, sessionMs: 3600000, diagnosticsEnabled: true };
  const store = new Store(config);
  const existing = store.one("SELECT id FROM families WHERE name='Synthetic A'");
  let a: { familyId: string; parentId: string; childId: string }, b: typeof a, siblingId: string;
  if (!existing) {
    a = await store.createFamily('Synthetic A', { name: 'a-parent', password: 'synthetic parent' }, { name: 'a-child', password: 'synthetic child' });
    b = await store.createFamily('Synthetic B', { name: 'b-parent', password: 'synthetic parent' }, { name: 'b-child', password: 'synthetic child' });
    siblingId = (await import('node:crypto')).randomUUID();
    store.run("INSERT INTO users(id,family_id,name,name_key,role,password) SELECT ?,family_id,'a-sibling','a-sibling','child',password FROM users WHERE id=?",
      siblingId, a.childId);
  } else {
    const ids = (family: string) => ({ familyId: store.one('SELECT id FROM families WHERE name=?', family).id,
      parentId: store.one("SELECT u.id FROM users u JOIN families f ON f.id=u.family_id WHERE f.name=? AND role='parent'", family).id,
      childId: store.one("SELECT u.id FROM users u JOIN families f ON f.id=u.family_id WHERE f.name=? AND u.name LIKE '%-child'", family).id });
    a = ids('Synthetic A'); b = ids('Synthetic B');
    siblingId = store.one("SELECT id FROM users WHERE name='a-sibling'").id;
  }
  const { app, service, safetyWorker, modelWorker } = await createApp(config, { store, boot: false, model: options.model, reports: options.reports, ai: options.ai, factory: h => new QuietMock(h) });
  await service.connect(a.familyId);
  if (!existing) {
    store.grant(a.familyId, a.childId, granted, true);
    store.grant(a.familyId, a.childId, shared, true);
    store.grant(a.familyId, siblingId, shared, true);
  }
  const session = (id: string) => store.createSession(store.user(store.one('SELECT * FROM users WHERE id=?', id)));
  type S = ReturnType<typeof session>;
  const req = (s: S | undefined, url: string, method: any = 'GET', payload?: any, origin = config.origin) => app.inject({
    url, method, payload, headers: s ? { cookie: 'sid=' + s.sid, 'x-csrf-token': s.csrf, origin } : { origin } });
  let serial = 0;
  /** A live incoming message, as a connector would deliver it. */
  const incoming = (group: string, text: string, extra: Partial<Incoming> = {}) => service.ingest(a.familyId, {
    id: `SYN${++serial}${extra.id ?? ''}`, groupId: group, sender: 'Synthetic sender', fromMe: false,
    time: Date.now(), kind: 'text', text, ...extra, ...(extra.id ? { id: extra.id } : {}) });
  return { dir, config, store, app, service, safetyWorker, modelWorker, a, b, siblingId, session, req, incoming,
    close: async () => { await app.close(); store.close(); if (!options.keep) rmSync(dir, { recursive: true, force: true }); } };
}
