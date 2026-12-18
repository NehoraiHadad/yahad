import type { Store } from '../store.js';

/** What the parent's account shows other people when a child uses it: read receipts,
 * typing and poll votes. Each is per child and on unless the parent turned it off. */
export const SHARING_KEYS = ['read', 'typing', 'polls'] as const;
export type SharingKey = (typeof SHARING_KEYS)[number];
export type ChildSharing = Record<SharingKey, boolean>;
export const SHARING_DEFAULTS: Readonly<ChildSharing> = Object.freeze({ read: true, typing: true, polls: true });

/** Additive table only (DATABASE_SCHEMA unchanged): an older release opens the database and
 * ignores it. A child without a row has the defaults; the row goes with the child. */
export function initializeSharing(store: Store) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS child_sharing (
    family_id TEXT NOT NULL, child_id TEXT NOT NULL,
    read INTEGER NOT NULL CHECK(read IN (0,1)),
    typing INTEGER NOT NULL CHECK(typing IN (0,1)),
    polls INTEGER NOT NULL CHECK(polls IN (0,1)),
    PRIMARY KEY(family_id,child_id),
    FOREIGN KEY(family_id,child_id) REFERENCES users(family_id,id) ON DELETE CASCADE
  );`);
}

export class SharingSettings {
  constructor(readonly store: Store) {}
  /** A child's switches, with the defaults for any never set. */
  get(f: string, c: string): ChildSharing {
    const row = this.store.one('SELECT read,typing,polls FROM child_sharing WHERE family_id=? AND child_id=?', f, c);
    return row ? { read: !!row.read, typing: !!row.typing, polls: !!row.polls } : { ...SHARING_DEFAULTS };
  }
  save(f: string, c: string, value: ChildSharing): ChildSharing {
    this.store.run(`INSERT INTO child_sharing VALUES(?,?,?,?,?) ON CONFLICT(family_id,child_id)
      DO UPDATE SET read=excluded.read,typing=excluded.typing,polls=excluded.polls`,
      f, c, Number(value.read), Number(value.typing), Number(value.polls));
    return this.get(f, c);
  }
}

/** May this account show `key` to other people? A parent always may (it is their own
 * account); a child as the parent's switch for that child says; anyone else never. */
export function sharingAllows(store: Store, familyId: string, userId: string, key: SharingKey): boolean {
  const role = store.one('SELECT role FROM users WHERE family_id=? AND id=?', familyId, userId)?.role;
  if (role === 'parent') return true;
  if (role !== 'child') return false;
  return store.sharing.get(familyId, userId)[key];
}
