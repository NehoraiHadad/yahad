import { z } from 'zod';
import { AppError, deny } from '../service.js';
import type { RouteContext } from '../route-context.js';
import type { Session } from '../store.js';
import { sharingAllows, type SharingKey } from './settings.js';

const sharingSchema = z.object({ read: z.boolean(), typing: z.boolean(), polls: z.boolean() }).strict();

/** 403 SHARING_OFF when the parent turned `key` off for this child. A parent passes. */
export function requireSharing(ctx: Pick<RouteContext, 'store'>, s: Session, key: SharingKey) {
  if (!sharingAllows(ctx.store, s.user.familyId, s.user.id, key)) throw new AppError(403, 'SHARING_OFF');
}

/** Parent only: "what others see" when a child uses the account. The child learns its own
 * switches from `/api/me` (`sharing`). */
export function registerSharingRoutes(ctx: RouteContext) {
  const { app, store, service } = ctx;
  const child = (f: string, c: string) => {
    if (!store.one("SELECT 1 FROM users WHERE family_id=? AND id=? AND role='child'", f, c)) throw deny();
  };

  app.get<{ Params: { c: string } }>('/api/parent/sharing/:c', async req => {
    ctx.parent(req.session);
    const f = req.session.user.familyId, c = z.uuid().parse(req.params.c);
    child(f, c);
    return { childId: c, ...store.sharing.get(f, c) };
  });

  app.put<{ Params: { c: string } }>('/api/parent/sharing/:c', async req => {
    ctx.parent(req.session);
    const f = req.session.user.familyId, c = z.uuid().parse(req.params.c);
    const data = sharingSchema.parse(req.body);
    child(f, c);
    const saved = store.sharing.save(f, c, data);
    // The child's `/api/me` carries the switches; what the child may open is unchanged.
    service.notify(f, undefined, 'identity');
    return { childId: c, ...saved };
  });
}
