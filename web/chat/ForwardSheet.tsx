import React, { useEffect, useReducer, useState } from 'react';
import type { Group } from '../app/types';
import { GroupAvatar } from '../GroupAvatar';
import type { PublicMessage } from '../../src/service';
import { Banner, Button, Dialog, ListRow, SearchField, Sheet, Spinner } from '../ui';
import { forwardAnyway, forwardMessage, forwardUncertain, subscribeForwards, type ForwardResult } from './forwardSends';

/** Above this many chats the sheet offers a search field. */
const SEARCH_AFTER = 8;

/** The chats a message can be forwarded to: the ones this account may read, as the list shows them. */
export function forwardTargets(groups: readonly Group[], query = ''): Group[] {
  const q = query.trim().toLocaleLowerCase();
  return groups.filter((g) => g.canRead && (!q || g.title.toLocaleLowerCase().includes(q)));
}

/** "העברה" (§5.2 message menu): picks one of the account's chats and forwards at once. The message
 * goes out from the parent's WhatsApp account, marked as forwarded; a child's name goes first. */
export function ForwardSheet({ message, from, groups, isParent, senderLabel, retryKey, onClose, onForwarded, onError }: {
  message: PublicMessage | null;
  from: string;
  groups: readonly Group[];
  isParent: boolean;
  senderLabel?: string;
  retryKey: string;
  onClose: () => void;
  onForwarded: (title: string) => void;
  onError: (error: unknown) => void;
}) {
  const [query, setQuery] = useState(''), [busy, setBusy] = useState<string | null>(null);
  // The chat whose forward stayed unclear after a check: the child decides about forwarding anyway.
  const [confirm, setConfirm] = useState<Group | null>(null), [note, setNote] = useState('');
  // Each forward keeps its identity (forwardSends.ts) until it is confirmed, also across an unclear outcome.
  const [, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeForwards(changed), []);
  useEffect(() => { setNote(''); setConfirm(null); }, [message?.id]);
  const targets = forwardTargets(groups, query);
  const unclear = !!message && groups.some((g) => forwardUncertain(from, message.id, g.id));
  const close = () => { if (busy) return; setQuery(''); onClose(); };
  const run = async (target: Group, send: typeof forwardMessage) => {
    if (!message || busy) return;
    const wasUnclear = forwardUncertain(from, message.id, target.id);
    setBusy(target.id); setNote(''); setConfirm(null);
    let result: ForwardResult;
    try { result = await send(from, message.id, target.id); }
    catch (e) { onError(e); return; }
    finally { setBusy(null); }
    if (result === 'forwarded') { setQuery(''); onForwarded(target.title); }
    else if (result === 'uncertain') setConfirm(target);
    else if (wasUnclear) setNote(`ההודעה לא הועברה אל ${target.title}. אפשר לנסות שוב.`);
  };
  return (
    <Sheet open={!!message} onClose={close} title="העברה לשיחה" className="cv-forward">
      <p className="cv-sheet-text">
        {isParent
          ? 'ההודעה תישלח מהחשבון שלך, ותסומן אצל כולם כהודעה שהועברה.'
          : `ההודעה תישלח מהחשבון של ההורה ותסומן כהודעה שהועברה.${senderLabel ? ` לפניה תופיע הודעה קצרה עם השם „${senderLabel}”.` : ''}`}
      </p>
      {unclear && (
        <Banner tone="warning" live="polite" title="לא ברור אם ההודעה הועברה">
          ייתכן שהיא כבר הגיעה. לחיצה על השיחה בודקת שוב, וההודעה לא תועבר שוב בלי אישור שלך.
        </Banner>
      )}
      {note && <p className="cv-sheet-text" role="status">{note}</p>}
      {groups.filter((g) => g.canRead).length > SEARCH_AFTER && (
        <SearchField className="cv-forward__search" label="חיפוש שיחה" placeholder="חיפוש שיחה" value={query} onChange={setQuery} />
      )}
      {targets.length ? (
        <ul className="cv-forward__list" aria-label="שיחות" aria-busy={!!busy}>
          {targets.map((g) => {
            const kind = g.kind === 'direct' ? 'person' : 'group';
            const uncertain = !!message && forwardUncertain(from, message.id, g.id);
            const where = g.id === from ? 'השיחה הזו' : kind === 'person' ? 'שיחה פרטית' : 'קבוצה';
            return (
              <li key={g.id}>
                <ListRow
                  disabled={!!busy}
                  onClick={() => void run(g, forwardMessage)}
                  aria-label={uncertain
                    ? `בדיקה אם ההודעה הועברה אל ${g.title}`
                    : `העברה אל ${g.title}${g.id === from ? ', השיחה הזו' : ''}`}
                  avatar={<GroupAvatar groupId={g.id} title={g.title} retryKey={retryKey} kind={kind} size="sm" />}
                  title={<bdi>{g.title}</bdi>}
                  secondary={uncertain ? 'לא ברור אם הועברה · לחיצה בודקת' : where}
                  trailing={busy === g.id ? <Spinner /> : undefined}
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="cv-sheet-text" role="status">{query ? 'לא נמצאה שיחה בשם הזה.' : 'אין שיחות להעברה.'}</p>
      )}
      <Dialog open={!!confirm} onClose={() => setConfirm(null)} title="להעביר שוב בכל זאת?"
        actions={<>
          <Button onClick={() => setConfirm(null)}>ביטול</Button>
          <Button variant="primary" onClick={() => { if (confirm) void run(confirm, forwardAnyway); }}>העברה בכל זאת</Button>
        </>}>
        <ul>
          <li>עדיין לא ברור אם ההודעה הגיעה אל <bdi>{confirm?.title}</bdi>.</li>
          <li>אם היא כבר הגיעה, היא תופיע שם פעמיים.</li>
        </ul>
      </Dialog>
    </Sheet>
  );
}
