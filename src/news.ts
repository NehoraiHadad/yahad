import { z } from 'zod';
import type { RouteContext } from './route-context.js';
import type { Store, User } from './store.js';

/** Which "what's new" a parent has already been shown (web/parent/news.ts numbers them), on
 * the server so a second phone does not show it again. Additive table only: an older
 * release ignores it. The row goes with the user. */
export function initializeNews(store: Store) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS news_seen (
    family_id TEXT NOT NULL, user_id TEXT NOT NULL, latest INTEGER NOT NULL,
    PRIMARY KEY(family_id,user_id), FOREIGN KEY(family_id,user_id) REFERENCES users(family_id,id) ON DELETE CASCADE
  );`);
}
export function registerNewsRoutes({ app, store, parent }: RouteContext) {
  const seen = ({ familyId, id }: User) => Number(store.one('SELECT latest FROM news_seen WHERE family_id=? AND user_id=?', familyId, id)?.latest ?? 0);
  app.get('/api/parent/news', async req => { parent(req.session); return { seen: seen(req.session.user) }; });
  app.put('/api/parent/news', async req => {
    parent(req.session);
    const value = z.object({ seen: z.number().int().min(0).max(100_000) }).strict().parse(req.body).seen, { user } = req.session;
    store.run('INSERT INTO news_seen VALUES(?,?,?) ON CONFLICT(family_id,user_id) DO UPDATE SET latest=max(latest,excluded.latest)', user.familyId, user.id, value);
    return { seen: seen(user) };
  });
}
