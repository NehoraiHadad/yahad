import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp, Images, MessageCircleOff, MoreVertical, Palette, RefreshCw, Search, ShieldCheck, Sprout, X } from 'lucide-react';
import { api } from '../api';
import type { Me } from '../app/types';
import { CatalogConversation, ConversationVerification } from '../CatalogConversation';
import { GroupAvatar } from '../GroupAvatar';
import { HistoryPanel } from '../HistoryPanel';
import { Banner, Button, Dialog, EmptyState, IconButton, Menu, SearchField, Sheet, avatarTint, cx, useToast } from '../ui';
import { Composer } from './Composer';
import { discardDraft, readDraft } from './drafts';
import { isVisualMedia, mentionsMe, streamItems } from './conversationLayout';
import { ForwardSheet } from './ForwardSheet';
import { MediaGallery, MediaViewer } from './MediaViewer';
import { MediaGrid, Message } from './Message';
import { MessageMenu } from './MessageMenu';
import { MissedSheet } from './MissedSheet';
import { markSharingNoteSeen, sharingNote, sharingNoteSeen } from './sharingNote';
import type { Conversation } from './useConversation';
import type { PublicMessage } from '../../src/service';

const FLASH_MS = 1600;

export function ConversationView({
  me,
  conversation: {
    groups, groupsVerified, groupsChecking, needsRefresh, refreshList, refreshGroupData,
    selected, selectGroup, activeSelected, verifyingSelection, current, composerGroup,
    online, typing, messages, refreshMessages, busy, cursor, oldBusy, loadOlder, newCount, setNewCount,
    viewport, bottom, nearBottom,
    searchOpen, setSearchOpen, search, setSearch, results, clearResults, find,
    menu, setMenu, reply, setReply, editing, setEditing, composerPending, composerBusyChanged, action,
    unread, jump, jumpTo, searchIndex, stepSearch, historyTick, revoked,
  },
  wallpaper,
  effects,
  flair,
  onOpenTheme,
  onError,
}: {
  me: Me;
  conversation: Pick<Conversation,
    'groups' | 'groupsVerified' | 'groupsChecking' | 'needsRefresh' | 'refreshList' | 'refreshGroupData'
    | 'selected' | 'selectGroup' | 'activeSelected' | 'verifyingSelection' | 'current' | 'composerGroup'
    | 'online' | 'typing' | 'messages' | 'refreshMessages' | 'busy' | 'cursor' | 'oldBusy' | 'loadOlder'
    | 'newCount' | 'setNewCount' | 'viewport' | 'bottom' | 'nearBottom' | 'searchOpen' | 'setSearchOpen'
    | 'search' | 'setSearch' | 'results' | 'clearResults' | 'find' | 'menu' | 'setMenu' | 'reply' | 'setReply'
    | 'editing' | 'setEditing' | 'composerPending' | 'composerBusyChanged' | 'action'
    | 'unread' | 'jump' | 'jumpTo' | 'searchIndex' | 'stepSearch' | 'historyTick' | 'revoked'>;
  wallpaper: string;
  effects: boolean;
  flair: string;
  onOpenTheme: () => void;
  onError: (error: unknown) => void;
}) {
  const c = me.capabilities;
  const isParent = me.user.role === 'parent';
  const connected = online && me.connection === 'connected';
  const menuAnchor = useRef<HTMLElement | null>(null), moreButton = useRef<HTMLButtonElement>(null), title = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [moreOpen, setMoreOpen] = useState(false), [galleryOpen, setGalleryOpen] = useState(false);
  const [viewer, setViewer] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PublicMessage | null>(null), [confirmRetry, setConfirmRetry] = useState<PublicMessage | null>(null);
  const [showParent, setShowParent] = useState<PublicMessage | null>(null), [showParentBusy, setShowParentBusy] = useState(false);
  const [missed, setMissed] = useState<PublicMessage | null>(null);
  const [forwarding, setForwarding] = useState<PublicMessage | null>(null);
  const toast = useToast();
  const [far, setFar] = useState(false), [announce, setAnnounce] = useState('');
  // Principle 3: once per device, a child learns what reading and typing here show others.
  const note = sharingNote(me);
  const [noteSeen, setNoteSeen] = useState(() => sharingNoteSeen(me.user.id));
  const readable = !!current?.canRead && groupsVerified;
  const direct = current?.kind === 'direct';
  const items = useMemo(() => streamItems(messages, unread), [messages, unread]);
  const media = useMemo(() => messages.filter(isVisualMedia), [messages]);
  const menuMessage = menu ? messages.find((m) => m.id === menu) ?? null : null;

  const say = (message: string) => toast.show({ message });
  // Access to the open chat was taken away: its draft leaves the device, after an offer to
  // copy it (§5.2 Revocation). By now the composer has gone, so nothing writes it back.
  useEffect(() => {
    if (!revoked) return;
    const text = readDraft(me.user.id, revoked.id)?.text.trim();
    discardDraft(me.user.id, revoked.id);
    if (text) toast.show({
      message: 'השיחה כבר לא זמינה כאן, וההודעה שהתחלתם לכתוב לא נשלחה.', duration: 10_000,
      action: { label: 'העתקת הטיוטה', onAction: () => void copyText(text, 'הטיוטה הועתקה') },
    });
  }, [revoked]);

  // Everything that belongs to one open chat closes with it (and on revocation).
  useEffect(() => {
    setViewer(null); setGalleryOpen(false); setMoreOpen(false); setConfirmDelete(null); setConfirmRetry(null);
    setShowParent(null); setForwarding(null); setFar(false); setAnnounce('');
    if (activeSelected) title.current?.focus({ preventScroll: true });
  }, [activeSelected]);

  // A jump (quote, search result, gallery link) scrolls the message to 40% of the
  // viewport, rings it for 1.6s and moves focus to it (§5.2 Jump).
  const [flash, setFlash] = useState<{ id: string; n: number } | null>(null);
  useEffect(() => {
    if (!jump) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      const v = viewport.current;
      const target = v?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(jump.id)}"]`);
      const row = target?.closest<HTMLElement>('.cv-row') ?? null;
      if (!v || !row) return;
      const top = row.getBoundingClientRect().top - v.getBoundingClientRect().top + v.scrollTop;
      v.scrollTop = top - v.clientHeight * 0.4;
      if (!row.hasAttribute('tabindex')) row.tabIndex = -1;
      row.focus({ preventScroll: true });
      // A state, not a DOM class, so a re-render keeps the ring; the key restarts it.
      setFlash({ id: jump.id, n: jump.n });
      t = setTimeout(() => setFlash((f) => (f?.n === jump.n ? null : f)), FLASH_MS);
    });
    return () => { cancelAnimationFrame(frame); clearTimeout(t); };
  }, [jump]);

  // Only the newest incoming message is announced, never a page of history.
  const newest = useRef<string | null>(null);
  useEffect(() => {
    const last = messages[messages.length - 1];
    const previous = newest.current;
    newest.current = last?.id ?? null;
    if (!last || busy || !previous || previous === last.id || last.fromMe || last.deleted) return;
    if (messages.findIndex((m) => m.id === previous) < 0) return;
    setAnnounce(`${mentionsMe(last) ? 'הזכירו אותך. ' : ''}${direct ? '' : last.sender + ': '}${last.text || 'הודעה חדשה'}`);
  }, [messages, busy, direct]);

  const onScroll = () => {
    const v = viewport.current!;
    const distance = v.scrollHeight - v.scrollTop - v.clientHeight;
    nearBottom.current = distance < 100;
    if (nearBottom.current) setNewCount(0);
    const isFar = distance > v.clientHeight;
    if (isFar !== far) setFar(isFar);
  };
  const toEnd = () => {
    bottom.current?.scrollIntoView({ behavior: 'smooth' });
    nearBottom.current = true;
    setNewCount(0);
  };
  const openMenu = (m: PublicMessage, anchor: HTMLElement) => {
    menuAnchor.current = anchor;
    setMenu(menu === m.id ? null : m.id);
  };
  const busyComposer = () => {
    if (!composerPending.current) return false;
    onError('ממתינים לסיום הפעולה הנוכחית לפני מעבר לעריכה או מענה.');
    return true;
  };
  const doReply = (m: PublicMessage) => {
    if (busyComposer()) return;
    setReply(m);
    setMenu(null);
  };
  const react = (m: PublicMessage, emoji: string) => {
    setMenu(null);
    void action(() =>
      api(`/groups/${encodeURIComponent(current!.id)}/messages/${encodeURIComponent(m.id)}/reaction`, 'POST', { emoji }),
    );
  };
  /** The family account's vote on a poll; the list is refreshed so the counts follow. */
  const vote = async (m: PublicMessage, options: number[]) => {
    const g = current!.id;
    try {
      await api(`/groups/${encodeURIComponent(g)}/messages/${encodeURIComponent(m.id)}/vote`, 'POST', { options });
      await refreshMessages(g);
      return true;
    } catch (e) {
      onError(e);
      return false;
    }
  };
  const copyText = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      say(done);
    } catch {
      onError('לא הצלחנו להעתיק. אפשר לסמן את הטקסט ולהעתיק ידנית.');
    }
  };
  const sendShowParent = async () => {
    if (!showParent || !current) return;
    setShowParentBusy(true);
    try {
      await api(`/groups/${encodeURIComponent(current.id)}/messages/${encodeURIComponent(showParent.id)}/show-parent`, 'POST', {});
      setShowParent(null);
      say('נשלח להורה');
    } catch (e) {
      setShowParent(null);
      onError(e);
    } finally {
      setShowParentBusy(false);
    }
  };
  const closeSearch = () => {
    setSearchOpen(false);
    clearResults();
    setSearch('');
  };
  const viewerIndex = viewer ? media.findIndex((m) => m.id === viewer) : -1;

  return (
    <section className={cx('conversation', readable && 'is-open')} aria-label={readable ? current!.title : undefined}>
      {current?.canRead && groupsVerified ? (
        <>
          <header className={cx('cv-bar', searchOpen && 'is-searching')}>
            {searchOpen ? (
              <form className="cv-search" onSubmit={find}>
                <IconButton label="סגירת החיפוש" onClick={closeSearch}><X aria-hidden /></IconButton>
                <SearchField
                  ref={searchInput}
                  label="חיפוש בהודעות של השיחה"
                  placeholder="חיפוש בשיחה"
                  value={search}
                  autoFocus
                  enterKeyHint="search"
                  onChange={(value) => { setSearch(value); if (!value) clearResults(); }}
                />
                {results !== null && (
                  <span className="cv-search__count" role="status">
                    {results.length ? <bdi>{searchIndex + 1} מתוך {results.length}</bdi> : 'לא נמצאו הודעות'}
                  </span>
                )}
                <IconButton label="תוצאה קודמת" disabled={!results?.length || searchIndex <= 0} onClick={() => stepSearch(-1)}>
                  <ChevronUp aria-hidden />
                </IconButton>
                <IconButton label="התוצאה הבאה" disabled={!results?.length || searchIndex >= results.length - 1} onClick={() => stepSearch(1)}>
                  <ChevronDown aria-hidden />
                </IconButton>
              </form>
            ) : (
              <>
                <IconButton className="cv-bar__back" label="חזרה לשיחות" onClick={() => selectGroup(null)}>
                  <ArrowLeft className="flip" aria-hidden />
                </IconButton>
                <GroupAvatar groupId={current.id} title={current.title} retryKey={me.connection} className={cx('y-avatar', direct ? 'y-avatar--person' : 'y-avatar--group', `y-avatar--t${avatarTint(current.id)}`, 'cv-bar__avatar')} />
                <div className="cv-bar__title">
                  <h2 ref={title} tabIndex={-1} dir="auto">{current.title}</h2>
                  <span>
                    {typing ? <span className="cv-typing-text">מקלידים…</span>
                      : !connected ? 'ממתינים לחיבור'
                        : direct ? 'שיחה פרטית' : 'קבוצה'}
                  </span>
                </div>
                <div className="cv-bar__actions">
                  <IconButton label="חיפוש בשיחה" onClick={() => { setSearchOpen(true); clearResults(); }}>
                    <Search aria-hidden />
                  </IconButton>
                  <IconButton label="מדיה, קבצים וקישורים" onClick={() => setGalleryOpen(true)}>
                    <Images aria-hidden />
                  </IconButton>
                  <IconButton ref={moreButton} label="עוד" aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)}>
                    <MoreVertical aria-hidden />
                  </IconButton>
                </div>
              </>
            )}
          </header>
          {!connected && (
            <Banner tone="warning" className="cv-banner" title={me.connection === 'needs_pairing' ? 'ההורה צריך לחבר מחדש את WhatsApp.' : 'החיבור נקטע. מנסים להתחבר מחדש.'}>
              אפשר לקרוא, והשליחה תחזור כשהחיבור יחזור.
            </Banner>
          )}
          {note && !noteSeen && (
            <Banner tone="info" className="cv-banner" title="מה אחרים רואים"
              action={<Button variant="quiet" onClick={() => { markSharingNoteSeen(me.user.id); setNoteSeen(true); }}>הבנתי</Button>}>
              {note}
            </Banner>
          )}
          <div className="cv-stage">
          <div className={`cv-stream message-viewport wallpaper-${wallpaper}`} ref={viewport} onScroll={onScroll} aria-label="הודעות" role="region" tabIndex={-1}>
            <div className="cv-stream__inner">
              <HistoryPanel localStore={me.connector === 'waha'} key={current.id} groupId={current.id} revision={historyTick} />
              {cursor && (
                <Button variant="quiet" className="cv-older" loading={oldBusy} icon={oldBusy ? undefined : <RefreshCw />} onClick={() => void loadOlder()}>
                  הודעות קודמות
                </Button>
              )}
              {busy ? (
                <div className="cv-skeleton" aria-busy="true" aria-label="טוענים הודעות">
                  <span /><span /><span />
                </div>
              ) : (
                items.map((item) => {
                  if (item.type === 'day') return <div key={item.key} className="cv-day" role="separator"><span>{item.label}</span></div>;
                  if (item.type === 'unread')
                    return (
                      <div key={item.key} className="cv-unread" data-unread-divider role="separator">
                        <span>{item.count === 1 ? 'הודעה חדשה אחת' : `${item.count} הודעות חדשות`}</span>
                      </div>
                    );
                  if (item.type === 'grid')
                    return (
                      <MediaGrid key={item.key} messages={item.messages} group={current.id} showSender={!direct && item.first}
                        first={item.first} last={item.last} menuFor={menu} onOpenMenu={openMenu} onOpenMedia={setViewer} />
                    );
                  const m = item.message;
                  return (
                      <Message
                        key={item.key}
                        userId={me.user.id}
                        message={m}
                        group={current.id}
                        caps={c}
                        showSender={!direct && item.first}
                        first={item.first}
                        last={item.last}
                        query={results !== null ? search : ''}
                        menuOpen={menu === m.id}
                        flash={flash?.id === m.id}
                        onOpenMenu={(anchor) => openMenu(m, anchor)}
                        onQuote={jumpTo}
                        onOpenMedia={setViewer}
                        onReaction={(emoji) => react(m, emoji)}
                        onRetry={() => setConfirmRetry(m)}
                        onVote={me.sharing?.polls !== false ? (options) => vote(m, options) : undefined}
                      />
                  );
                })
              )}
              {!busy && !messages.length && (
                <EmptyState icon={<Sprout />} title="מילה קטנה מתחילה שיחה" text="אפשר לשלוח את ההודעה הראשונה." className="cv-empty" />
              )}
              {typing && <div className="cv-typing" aria-hidden="true"><span /><span /><span /></div>}
              <div ref={bottom} className="cv-end" />
            </div>
          </div>
          <p className="sr-only" aria-live="polite">{announce}</p>
          {(far || newCount > 0) && !busy && (
            <button type="button" className="cv-to-end" onClick={toEnd}>
              <ChevronDown size={20} aria-hidden="true" />
              לסוף השיחה
              {newCount > 0 && <span className="cv-to-end__count" aria-label={`${newCount} הודעות חדשות`}>{newCount}</span>}
            </button>
          )}
          </div>
          <Menu
            open={moreOpen}
            onClose={() => setMoreOpen(false)}
            anchor={moreButton}
            prefer="block-end"
            label="עוד אפשרויות"
            items={[{ id: 'look', label: 'מראה אישי', icon: <Palette />, onSelect: onOpenTheme }]}
            header={me.connector === 'mock' ? <p className="cv-more-note">מצב דוגמה: ההודעות, התגובות והסטטוסים מדומים.</p> : undefined}
          />
          <MessageMenu
            open={!!menuMessage}
            anchor={menuAnchor}
            userId={me.user.id}
            isParent={isParent}
            showParent={!isParent}
            missed={!!me.messageCheck}
            message={menuMessage}
            caps={c}
            onClose={() => setMenu(null)}
            onReply={() => menuMessage && doReply(menuMessage)}
            onForward={() => { setForwarding(menuMessage); setMenu(null); }}
            onReaction={(emoji) => menuMessage && react(menuMessage, emoji)}
            onCopy={() => menuMessage && void copyText(menuMessage.text, 'ההודעה הועתקה')}
            onShowParent={() => setShowParent(menuMessage)}
            onMissed={() => setMissed(menuMessage)}
            onEdit={() => {
              if (busyComposer()) return;
              setEditing(menuMessage);
              setMenu(null);
            }}
            onDelete={() => setConfirmDelete(menuMessage)}
          />
          <MediaGallery
            open={galleryOpen}
            messages={messages}
            group={current.id}
            hasOlder={!!cursor}
            loadingOlder={oldBusy}
            onLoadOlder={() => void loadOlder()}
            onClose={() => setGalleryOpen(false)}
            onOpenMedia={(id) => { setGalleryOpen(false); setViewer(id); }}
            onJump={(id) => { setGalleryOpen(false); void jumpTo(id); }}
          />
          {viewerIndex >= 0 && (
            <MediaViewer
              items={media}
              index={viewerIndex}
              group={current.id}
              onIndex={(i) => setViewer(media[i].id)}
              onClose={() => setViewer(null)}
              onReply={c.reply ? (m) => { setViewer(null); doReply(m); } : undefined}
              onShowParent={!isParent ? (m) => setShowParent(m) : undefined}
            />
          )}
        </>
      ) : verifyingSelection && selected && groups.some(g => g.id === selected) ? (
        <ConversationVerification title={groups.find(g => g.id === selected)!.title} checking={groupsChecking} onBack={() => selectGroup(null)} onRetry={() => void refreshList()} />
      ) : revoked && (!current || current.id === revoked.id) ? (
        <div className="cv-gone">
          <EmptyState
            icon={<MessageCircleOff />}
            title="השיחה הזו כבר לא זמינה כאן."
            text={isParent ? 'הגישה לשיחה השתנתה.' : 'ההורה שינה את השיחות שמופיעות כאן.'}
            action={<Button variant="secondary" onClick={() => selectGroup(null)}>חזרה לשיחות</Button>}
          />
        </div>
      ) : current ? (
        <CatalogConversation title={current.title} onBack={() => selectGroup(null)} onRetry={() => void refreshList()} />
      ) : (
        <div className="cv-welcome">
          <div className="cv-welcome__mark" aria-hidden="true"><Sprout /></div>
          <h1>טוב להיות יחד.</h1>
          <p>בוחרים שיחה מהרשימה, ומתחילים לדבר.</p>
          {needsRefresh ? (
            <Button variant="secondary" icon={<RefreshCw />} onClick={() => void refreshList()}>לנסות לטעון שוב</Button>
          ) : (
            <p className="cv-welcome__foot">
              <ShieldCheck size={18} aria-hidden="true" />
              {isParent ? 'הסינון ברשימה לא משנה הרשאות.' : 'כאן מופיעות השיחות שההורה בחר.'}
            </p>
          )}
          {me.connector === 'mock' && <p className="cv-welcome__foot">מצב דוגמה, בלי חיבור לחשבון WhatsApp.</p>}
        </div>
      )}
      {composerGroup && (
          <Composer
            key={composerGroup.id}
            group={composerGroup.id}
            messages={messages}
            caps={c}
            typing={!!c.typing && me.sharing?.typing !== false}
            onBusyChange={composerBusyChanged}
            maxMedia={me.maxMedia}
            effects={effects}
            flair={flair}
            enabled={!!activeSelected && online && me.connection === 'connected'}
            suspended={!activeSelected}
            reply={reply}
            clearReply={() => setReply(null)}
            editing={editing}
            clearEditing={() => setEditing(null)}
            userId={me.user.id}
            onRestoreReply={setReply}
            mentionable={!!c.mentions && composerGroup.kind !== 'direct'}
            viewport={viewport}
            senderLabel={me.user.role === 'child' ? me.senderLabel : undefined}
            onSent={() => {
              setEditing(null);
              nearBottom.current = true;
              void refreshGroupData();
              void refreshMessages(composerGroup.id).then(() => {
                bottom.current?.scrollIntoView({ behavior: 'smooth' });
                nearBottom.current = true;
                setNewCount(0);
              });
            }}
            onError={onError}
          />
      )}
      <Dialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        destructive
        title="למחוק את ההודעה לכולם?"
        actions={<>
          <Button onClick={() => setConfirmDelete(null)}>ביטול</Button>
          <Button variant="danger-solid" onClick={() => {
            const m = confirmDelete!;
            setConfirmDelete(null);
            void action(() => api(`/groups/${encodeURIComponent(current!.id)}/messages/${encodeURIComponent(m.id)}`, 'DELETE'));
          }}>מחיקת ההודעה</Button>
        </>}
      >
        <ul>
          <li>ההודעה תימחק אצל כל מי שבשיחה.</li>
          <li>במקומה יופיע „ההודעה נמחקה”.</li>
        </ul>
      </Dialog>
      <Dialog
        open={!!confirmRetry}
        onClose={() => setConfirmRetry(null)}
        title="לשלוח את ההודעה שוב?"
        actions={<>
          <Button onClick={() => setConfirmRetry(null)}>ביטול</Button>
          <Button variant="primary" onClick={() => {
            const m = confirmRetry!;
            setConfirmRetry(null);
            // The same request again: the text without the name prefix, and the same mentions.
            const prefix = m.authorLabel && m.text.startsWith(m.authorLabel + ': ') ? m.authorLabel.length + 2 : 0;
            const mentions = (m.mentions ?? []).flatMap((x) => x.token && x.start >= prefix ? [{ token: x.token, start: x.start - prefix, length: x.length }] : []);
            void action(() =>
              api('/groups/' + encodeURIComponent(current!.id) + '/messages', 'POST', {
                clientId: m.clientId,
                text: m.text.slice(prefix),
                replyId: m.reply?.id,
                ...(mentions.length ? { mentions } : {}),
              }),
            );
          }}>שליחה שוב</Button>
        </>}
      >
        <p>השרת אישר שההודעה לא יצאה. היא תישלח שוב עם אותו מזהה.</p>
      </Dialog>
      {current && (
        <ForwardSheet
          message={forwarding}
          from={current.id}
          groups={groups}
          isParent={isParent}
          senderLabel={me.senderLabel}
          retryKey={me.connection}
          onClose={() => setForwarding(null)}
          onForwarded={(title) => { setForwarding(null); say(`ההודעה הועברה אל ${title}`); void refreshGroupData(); }}
          onError={onError}
        />
      )}
      {current && <MissedSheet groupId={current.id} message={missed} onClose={() => setMissed(null)} onError={onError} />}
      <Sheet
        open={!!showParent}
        onClose={() => setShowParent(null)}
        title="להראות להורה?"
        footer={<div className="cv-sheet-actions">
          <Button onClick={() => setShowParent(null)}>ביטול</Button>
          <Button variant="primary" loading={showParentBusy} onClick={() => void sendShowParent()}>להראות להורה</Button>
        </div>}
      >
        <p className="cv-sheet-text">ההורה יראה את ההודעה הזו ו־5 ההודעות שלפניה. אף אחד אחר לא יודע.</p>
      </Sheet>
    </section>
  );
}
