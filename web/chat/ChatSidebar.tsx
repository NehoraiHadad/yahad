import React from 'react';
import { ChevronLeft, Flower2, LoaderCircle, LockKeyhole, MessageCircleHeart, Palette, Search, Settings, ShieldCheck } from 'lucide-react';
import type { Me } from '../app/types';
import { GroupAvatar } from '../GroupAvatar';
import { ParentChatFilter, parentEmptyMessage } from '../ParentChatFilter';
import { LegacyIconButton as IconButton } from '../ui/legacy';
import { UsageIndicator } from '../UsageBudget';
import { profileIcons, time } from './shared';
import type { Conversation } from './useConversation';

export function ChatSidebar({
  me,
  conversation: {
    budget, usageSuspended,
    visibleGroups, listedGroups, listBusy, groupsVerified, refreshList,
    query, setQuery, chatFilter, changeFilter, filterOverview, filterVerified,
    selected, selectGroup,
  },
  flair,
  logout,
  parent,
  onOpenTheme,
  onOpenSettings,
}: {
  me: Me;
  conversation: Pick<Conversation,
    'budget' | 'usageSuspended' | 'visibleGroups' | 'listedGroups' | 'listBusy' | 'groupsVerified'
    | 'refreshList' | 'query' | 'setQuery' | 'chatFilter' | 'changeFilter' | 'filterOverview'
    | 'filterVerified' | 'selected' | 'selectGroup'>;
  flair: string;
  logout: () => Promise<void>;
  parent: () => void;
  onOpenTheme: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <aside className="sidebar">
      <header className="side-top">
        <a className="brand" href="/" onClick={(e) => e.preventDefault()}>
          <MessageCircleHeart />
          יחד<span>השיחות שלנו</span>
        </a>
        <IconButton label="מראה אישי" onClick={onOpenTheme}>
          <Palette size={21} />
        </IconButton>
      </header>
      {me.user.role === 'child' && <UsageIndicator status={budget.status} paused={usageSuspended}/>}
      <div className="side-title">
        <div>
          <span className="eyebrow">קצת מילים, הרבה ביחד</span>
          <h1>
            השיחות שלי<span className="tiny-flower">✳</span>
          </h1>
        </div>
        <span className="count" aria-label={`${listedGroups.length} שיחות מוצגות`}>{listedGroups.length}</span>
      </div>
      {me.user.role === 'parent' && <ParentChatFilter filter={chatFilter} overview={filterOverview}
        verified={filterVerified} onChange={changeFilter} />}
      <label className="group-search">
        <Search size={18} />
        <input
          type="search"
          aria-label="חיפוש שיחה"
          placeholder="איזו שיחה מחפשים?"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && <button type="button" className="text-button clear-group-search" onClick={() => setQuery('')}>ניקוי</button>}
      </label>
      <div className="group-list">
        {listBusy ? (
          <div className="list-loading">
            <LoaderCircle className="spin" />
            טוענים שיחות…
          </div>
        ) : (
          listedGroups
            .map((g, i) => {
              return (
                <button
                  key={g.id}
                  className={'group-row ' + (g.id === selected ? 'active ' : '') + (!g.canRead ? 'catalog-only' : '')}
                  onClick={() => selectGroup(g.id)}
                >
                  <GroupAvatar groupId={g.id} title={g.title} retryKey={me.connection} className={'avatar av-' + (i % 3)} />
                  <div className="group-info">
                    <div className="group-heading">
                      <b>{g.title}{g.kind && <small className="chat-kind">{g.kind === 'direct' ? 'שיחה פרטית' : 'קבוצה'}</small>}</b>
                      <span>{groupsVerified && g.canRead && g.last ? time(g.last.time) : ''}</span>
                    </div>
                    <div className="group-preview">
                      {!groupsVerified
                        ? 'בודקים את הגישה לתוכן…'
                        : !g.canRead
                        ? 'הגישה לשיחה אינה זמינה כרגע'
                        : g.last?.deleted
                        ? 'הודעה נמחקה'
                        : g.last?.text ||
                          (g.last?.kind === 'audio'
                            ? '🎙 הודעה קולית'
                            : g.last?.kind === 'image'
                              ? 'תמונה'
                              : 'כאן מתחילה השיחה')}
                    </div>
                  </div>
                  {groupsVerified && g.canRead && (g.unreadCount || 0) > 0 &&
                    <span className="chat-unread-badge" aria-label={`${g.unreadCount} הודעות שלא נקראו בחשבון הזה`}>{g.unreadCount! > 99 ? '99+' : g.unreadCount}</span>}
                  {g.id === selected && <span className="selected-dot" />}
                </button>
              );
            })
        )}
        {!listBusy && !!visibleGroups.length && !listedGroups.length && (
          <div className="empty-list" role="status">
            <Search />
            <h3>לא נמצאו שיחות</h3>
            <p>נסו שם אחר או נקו את החיפוש כדי לחזור לרשימה.</p>
            <button type="button" className="text-button" onClick={() => setQuery('')}>ניקוי חיפוש</button>
          </div>
        )}
        {!listBusy && !visibleGroups.length && (
          <div className="empty-list">
            <ShieldCheck />
            <h3>כאן יופיעו השיחות</h3>
            <p>{me.user.role === 'parent' ? parentEmptyMessage(chatFilter, filterOverview, filterVerified) : 'השיחות שההורה יבחר יופיעו כאן.'}</p>
            <button className="text-button" onClick={() => void refreshList()}>
              רענון
            </button>
          </div>
        )}
      </div>
      <div className="side-footer">
        <div className="safe-note">
          <ShieldCheck size={16} />
          <span>{me.user.role === 'parent' ? 'חשבון הורה · הסינון לא משנה הרשאות' : 'רק השיחות שנבחרו בשבילך'}</span>
        </div>
        <div className="profile-row">
          <div className="profile-avatar" aria-hidden="true">{React.createElement(profileIcons[flair] || Flower2, { size: 24 })}</div>
          <div>
            <b>{me.user.role === 'parent' ? 'חשבון הורה' : 'המרחב שלי'}</b>
            <span>
              {me.connector === 'mock'
                ? 'סביבת דוגמה · הודעות מדומות'
                : me.senderLabel
                  ? 'חתימה: ' + me.senderLabel
                  : 'שולחים מהמספר של ההורה'}
            </span>
          </div>
          <IconButton label="הגדרות חשבון" onClick={onOpenSettings}>
            <Settings size={18} />
          </IconButton>
          <IconButton label="נעילה ויציאה" onClick={() => void logout()}>
            <LockKeyhole size={19} />
          </IconButton>
        </div>
        {me.user.role === 'parent' && (
          <button className="parent-shortcut" onClick={parent}>
            ניהול להורה <ChevronLeft size={15} />
          </button>
        )}
      </div>
    </aside>
  );
}
