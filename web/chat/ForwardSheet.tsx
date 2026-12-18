import React, { useRef, useState } from 'react';
import { api } from '../api';
import type { Group } from '../app/types';
import { newClientId } from '../clientId';
import { GroupAvatar } from '../GroupAvatar';
import type { PublicMessage } from '../../src/service';
import { ListRow, SearchField, Sheet, Spinner } from '../ui';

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
  // One identity per message and chat while the page is open: a repeat after a proven
  // non-submission is the same send, which the server submits at most once.
  const ids = useRef(new Map<string, string>());
  const targets = forwardTargets(groups, query);
  const close = () => { if (busy) return; setQuery(''); onClose(); };
  const forward = async (target: Group) => {
    if (!message || busy) return;
    const key = message.id + '\n' + target.id;
    const clientId = ids.current.get(key) ?? newClientId();
    ids.current.set(key, clientId);
    setBusy(target.id);
    try {
      await api(`/groups/${encodeURIComponent(from)}/messages/${encodeURIComponent(message.id)}/forward`, 'POST', { to: target.id, clientId });
      ids.current.delete(key);
      setQuery('');
      onForwarded(target.title);
    } catch (e) {
      // Only a proven non-submission keeps the identity for another try; anything else starts afresh.
      if ((e as { sendOutcome?: string }).sendOutcome !== 'not_submitted') ids.current.delete(key);
      onError(e);
    } finally { setBusy(null); }
  };
  return (
    <Sheet open={!!message} onClose={close} title="העברה לשיחה" className="cv-forward">
      <p className="cv-sheet-text">
        {isParent
          ? 'ההודעה תישלח מהחשבון שלך, ותסומן אצל כולם כהודעה שהועברה.'
          : `ההודעה תישלח מהחשבון של ההורה ותסומן כהודעה שהועברה.${senderLabel ? ` לפניה תופיע הודעה קצרה עם השם „${senderLabel}”.` : ''}`}
      </p>
      {groups.filter((g) => g.canRead).length > SEARCH_AFTER && (
        <SearchField className="cv-forward__search" label="חיפוש שיחה" placeholder="חיפוש שיחה" value={query} onChange={setQuery} />
      )}
      {targets.length ? (
        <ul className="cv-forward__list" aria-label="שיחות" aria-busy={!!busy}>
          {targets.map((g) => {
            const kind = g.kind === 'direct' ? 'person' : 'group';
            return (
              <li key={g.id}>
                <ListRow
                  disabled={!!busy}
                  onClick={() => void forward(g)}
                  aria-label={`העברה אל ${g.title}${g.id === from ? ', השיחה הזו' : ''}`}
                  avatar={<GroupAvatar groupId={g.id} title={g.title} retryKey={retryKey} kind={kind} size="sm" />}
                  title={<bdi>{g.title}</bdi>}
                  secondary={g.id === from ? 'השיחה הזו' : kind === 'person' ? 'שיחה פרטית' : 'קבוצה'}
                  trailing={busy === g.id ? <Spinner /> : undefined}
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="cv-sheet-text" role="status">{query ? 'לא נמצאה שיחה בשם הזה.' : 'אין שיחות להעברה.'}</p>
      )}
    </Sheet>
  );
}
