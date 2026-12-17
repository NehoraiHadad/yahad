import React from 'react';
import { ArrowRight, ChevronDown, Flower2, LoaderCircle, LockKeyhole, MessageCircleHeart, Palette, RefreshCw, Search, ShieldCheck, WifiOff, X } from 'lucide-react';
import { api } from '../api';
import type { Me } from '../app/types';
import { CatalogConversation, ConversationVerification } from '../CatalogConversation';
import { GroupAvatar } from '../GroupAvatar';
import { HistoryPanel } from '../HistoryPanel';
import { LegacyIconButton as IconButton } from '../ui/legacy';
import { Composer } from './Composer';
import { Message } from './Message';
import type { Conversation } from './useConversation';

export function ConversationView({
  me,
  conversation: {
    groups, groupsVerified, groupsChecking, needsRefresh, refreshList, refreshGroupData,
    selected, selectGroup, activeSelected, verifyingSelection, current, composerGroup,
    online, typing, messages, refreshMessages, busy, cursor, oldBusy, loadOlder, newCount, setNewCount,
    viewport, bottom, nearBottom,
    searchOpen, setSearchOpen, search, setSearch, results, setResults, find,
    menu, setMenu, reply, setReply, editing, setEditing, composerPending, composerBusyChanged, action,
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
    | 'search' | 'setSearch' | 'results' | 'setResults' | 'find' | 'menu' | 'setMenu' | 'reply' | 'setReply'
    | 'editing' | 'setEditing' | 'composerPending' | 'composerBusyChanged' | 'action'>;
  wallpaper: string;
  effects: boolean;
  flair: string;
  onOpenTheme: () => void;
  onError: (error: unknown) => void;
}) {
  const c = me.capabilities;
  return (
    <section className="conversation">
      {current?.canRead && groupsVerified ? (
        <>
          <header className="chat-header">
            <IconButton className="back" label="חזרה לשיחות" onClick={() => selectGroup(null)}>
              <ArrowRight />
            </IconButton>
            <GroupAvatar groupId={current.id} title={current.title} retryKey={me.connection} />
            <div className="chat-title">
              <h2>{current.title}</h2>
              <span>
                {typing ? (
                  <span className="typing-text">
                    מקלידים<span className="typing-dots">•••</span>
                  </span>
                ) : (
                  <>
                    <span
                      className={
                        'connection-dot ' +
                        (online && me.connection === 'connected' ? '' : 'offline')
                      }
                    />
                    {online && me.connection === 'connected'
                      ? 'מחוברים, אפשר לדבר'
                      : 'ממתינים לחיבור'}
                  </>
                )}
              </span>
            </div>
            <div className="header-actions">
              <IconButton
                label="חיפוש בשיחה"
                onClick={() => {
                  setSearchOpen(!searchOpen);
                  setResults(null);
                }}
              >
                <Search size={21} />
              </IconButton>
              <IconButton label="מראה אישי" onClick={onOpenTheme}>
                <Palette size={21} />
              </IconButton>
            </div>
          </header>
          {(!online || me.connection !== 'connected') && (
            <div className="connection-banner">
              <WifiOff size={17} />{' '}
              {me.connection === 'needs_pairing'
                ? 'ההורה צריך לקשר מחדש את WhatsApp.'
                : 'החיבור נקטע. מנסים להתחבר מחדש…'}{' '}
              השליחה תתאפשר כשהחיבור יחזור.
            </div>
          )}
          {me.connector === 'mock' && (
            <div className="demo-label">
              <span />
              מצב דוגמה · ההודעות, התגובות והסטטוסים מדומים
            </div>
          )}
          {searchOpen && (
            <form className="message-search" onSubmit={find}>
              <Search size={18} />
              <input
                aria-label="חיפוש בהודעות"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="מחפשים משהו בשיחה…"
              />
              <button className="small-button">חיפוש</button>
              <IconButton
                label="סגירת חיפוש"
                onClick={() => {
                  setSearchOpen(false);
                  setResults(null);
                }}
              >
                <X size={18} />
              </IconButton>
            </form>
          )}
          <div
            className={`message-viewport wallpaper-${wallpaper}`}
            ref={viewport}
            onScroll={() => {
              const v = viewport.current!;
              nearBottom.current = v.scrollHeight - v.scrollTop - v.clientHeight < 100;
              if (nearBottom.current) setNewCount(0);
            }}
          >
            <div className="history-note">
              <LockKeyhole size={12} /> המרחב משותף עם ההורה · ההיסטוריה עשויה להיות חלקית
            </div>
            {cursor && results === null && (
              <button
                className="older-button"
                disabled={oldBusy}
                onClick={() => void loadOlder()}
              >
                {oldBusy ? <LoaderCircle className="spin" size={16} /> : <RefreshCw size={14} />}{' '}
                הודעות קודמות
              </button>
            )}
            {results === null && <HistoryPanel localStore={me.connector === 'waha'} key={current.id} groupId={current.id} />}
            <div className="day-marker">
              {results !== null ? `תוצאות חיפוש · ${results.length}` : 'השיחה שלנו'}
            </div>
            {busy ? (
              <div className="message-skeleton">
                <div />
                <div />
                <div />
              </div>
            ) : (
              (results || messages).map((m, index) => (
                <React.Fragment key={m.id}>
                  {index > 0 &&
                    new Date((results || messages)[index - 1].time).toDateString() !==
                      new Date(m.time).toDateString() && (
                      <div className="day-marker">
                        {new Intl.DateTimeFormat('he-IL', {
                          day: 'numeric',
                          month: 'long',
                        }).format(m.time)}
                      </div>
                    )}
                  <Message
                    userId={me.user.id}
                    isParent={me.user.role === 'parent'}
                    message={m}
                    group={current.id}
                    caps={c}
                    menu={menu === m.id}
                    onMenu={() => setMenu(menu === m.id ? null : m.id)}
                    onReply={() => {
                      if (composerPending.current) { onError('ממתינים לסיום הפעולה הנוכחית לפני מעבר לעריכה או מענה.'); return; }
                      setReply(m);
                      setMenu(null);
                    }}
                    onReaction={(emoji) => {
                      setMenu(null);
                      void action(() =>
                        api(
                          `/groups/${encodeURIComponent(current.id)}/messages/${encodeURIComponent(m.id)}/reaction`,
                          'POST',
                          { emoji },
                        ),
                      );
                    }}
                    onEdit={() => {
                      if (composerPending.current) { onError('ממתינים לסיום הפעולה הנוכחית לפני מעבר לעריכה או מענה.'); return; }
                      setEditing(m);
                      setMenu(null);
                    }}
                    onDelete={() => {
                      setMenu(null);
                      if (confirm('למחוק את ההודעה לכולם?'))
                        void action(() =>
                          api(
                            `/groups/${encodeURIComponent(current.id)}/messages/${encodeURIComponent(m.id)}`,
                            'DELETE',
                          ),
                        );
                    }}
                    onRetry={() => {
                      if (confirm('ייתכן שההודעה כבר הגיעה. לנסות לשלוח שוב באותו מזהה?'))
                        void action(() =>
                          api('/groups/' + encodeURIComponent(current.id) + '/messages', 'POST', {
                            clientId: m.clientId,
                            text: m.authorLabel && m.text.startsWith(m.authorLabel + ': ') ? m.text.slice(m.authorLabel.length + 2) : m.text,
                            replyId: m.reply?.id,
                          }),
                        );
                    }}
                  />
                </React.Fragment>
              ))
            )}
            {!busy && !messages.length && (
              <div className="conversation-empty">
                <Flower2 />
                <h2>מילה קטנה מתחילה שיחה</h2>
                <p>אפשר לשלוח את ההודעה הראשונה שלך.</p>
              </div>
            )}
            {results !== null && !results.length && (
              <div className="conversation-empty">לא נמצאו הודעות מתאימות.</div>
            )}
            {typing && (
              <div className="typing-bubble">
                מקלידים <span>● ● ●</span>
              </div>
            )}
            <div ref={bottom} />
          </div>
          {newCount > 0 && (
            <button
              className="new-messages"
              onClick={() => {
                bottom.current?.scrollIntoView({ behavior: 'smooth' });
                setNewCount(0);
              }}
            >
              הודעות חדשות <ChevronDown size={16} />
            </button>
          )}

        </>
      ) : verifyingSelection && selected && groups.some(g => g.id === selected) ? (
        <ConversationVerification title={groups.find(g => g.id === selected)!.title} checking={groupsChecking} onBack={() => selectGroup(null)} onRetry={() => void refreshList()} />
      ) : current ? (
        <CatalogConversation title={current.title} onBack={() => selectGroup(null)} onRetry={() => void refreshList()} />
      ) : (
        <div className="welcome">
          <div className="welcome-emblem">
            <MessageCircleHeart size={66} />
            <span>✦</span>
            <Flower2 />
          </div>
          <span className="eyebrow">המרחב שלנו, בקצב שלנו</span>
          <h1>טוב להיות יחד.</h1>
          <p>
            בוחרים שיחה, שולחים חיוך,
            <br />
            ומשתפים במה שעובר עלינו.
          </p>
          {needsRefresh ? (
            <button className="small-button" onClick={() => void refreshList()}>
              לא הצלחנו לטעון. לנסות שוב
            </button>
          ) : (
            <span className="welcome-foot">
              <ShieldCheck size={16} /> {me.user.role === 'parent' ? 'השיחות מופיעות בצד · הסינון לא משנה הרשאות' : 'השיחות שנבחרו מופיעות בצד'}
            </span>
          )}
          {me.connector === 'mock' && (
            <div className="demo-label">מצב דוגמה · ללא חיבור לחשבון WhatsApp</div>
          )}
        </div>
      )}
      {composerGroup && (
          <Composer
            key={composerGroup.id}
            group={composerGroup.id}
            messages={messages}
            caps={c}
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
            onSent={() => {
              setReply(null);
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
    </section>
  );
}
