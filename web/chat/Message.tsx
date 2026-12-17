import { AlertCircle, Check, CheckCheck, Download, FileText, LoaderCircle, Mic, MoreHorizontal } from 'lucide-react';
import type { Capabilities } from '../../src/connectors/types';
import { readOnlyKind } from '../../src/rich-content';
import type { PublicMessage } from '../../src/service';
import { MessageImage } from '../MessageImage';
import { PollMessage } from '../PollMessage';
import { SharedContentMessage } from '../SharedContentMessage';
import { LegacyIconButton as IconButton } from '../ui/legacy';
import { MessageMenu } from './MessageMenu';
import { time } from './shared';

export function Message({
  userId,
  isParent,
  message: m,
  group,
  caps,
  menu,
  onMenu,
  onReply,
  onReaction,
  onEdit,
  onDelete,
  onRetry,
}: {
  userId: string;
  isParent: boolean;
  message: PublicMessage;
  group: string;
  caps: Partial<Capabilities>;
  menu: boolean;
  onMenu: () => void;
  onReply: () => void;
  onReaction: (e: string) => void;
  onEdit: () => void;
  onDelete: () => void;
  onRetry: () => void;
}) {
  const url = m.mediaId
    ? `/api/groups/${encodeURIComponent(group)}/media/${encodeURIComponent(m.mediaId)}`
    : null;
  const statusTitle: Record<string, string> = {
    sent: 'השרת של WhatsApp קיבל את ההודעה',
    pending: 'ממתינה לאישור השרת',
    delivered: 'נמסרה — בקבוצה: לכל המשתתפים',
    read: 'נקראה — בקבוצה: על ידי כל המשתתפים',
    failed: 'ההודעה לא הוגשה לשליחה — אפשר לנסות שוב',
    unknown: 'מצב מסירה אינו ידוע',
  };
  return (
    <article data-local-unread-id={!m.fromMe && !m.deleted ? m.id : undefined} className={'message-row ' + (m.fromMe ? 'outgoing' : 'incoming')}>
      <div className={'bubble ' + (m.kind === 'sticker' ? 'sticker-bubble' : '')}>
        <div className="bubble-top">
          {!m.fromMe && <b className="sender">{m.sender}</b>}
          {!m.deleted && !readOnlyKind(m.kind) && (
            <IconButton className="message-menu-button" label="פעולות בהודעה" onClick={onMenu}>
              <MoreHorizontal size={17} />
            </IconButton>
          )}
        </div>
        {m.reply && !m.deleted && (
          <div className="quote">
            <b>{m.reply.sender}</b>
            <span dir="auto">{m.reply.text}</span>
          </div>
        )}
        {m.deleted ? (
          <p className="deleted">ההודעה נמחקה</p>
        ) : (
          <>
            {(m.kind==='contact'||m.kind==='location'||m.kind==='interactive') && <SharedContentMessage text={m.text}/>}
            {m.kind==='poll' && <PollMessage question={m.text} options={m.poll?.options} results={m.pollResults}/>}
            {url && (m.kind === 'image' || m.kind === 'sticker') && (
              <MessageImage key={url} url={url} sticker={m.kind==='sticker'} alt={m.kind==='sticker'?'מדבקה':m.text||'תמונה שנשלחה בשיחה'}/>
            )}
            {url && m.kind === 'video' && (
              <video controls preload="metadata" playsInline src={url} />
            )}
            {url && m.kind === 'audio' && (
              <div className="voice-message">
                <div className="voice-icon">
                  <Mic size={21} />
                </div>
                <audio controls preload="metadata" src={url} />
              </div>
            )}
            {url && m.kind === 'document' && (
              <a className="document" href={url} download={m.filename}>
                <div>
                  <FileText size={25} />
                </div>
                <span>
                  <b>{m.filename || 'קובץ מצורף'}</b>
                  <small>מסמך · לחיצה להורדה</small>
                </span>
                <Download size={19} />
              </a>
            )}
            {!url && m.kind !== 'text' && m.kind !== 'unsupported' && !readOnlyKind(m.kind) && (
              <p className="media-missing">
                <AlertCircle size={15} /> המדיה לא נשמרה או שכבר אינה זמינה
              </p>
            )}
            {!url&&!m.text&&(m.kind==='text'||m.kind==='unsupported')&&<p className="media-missing" role="status">תוכן ההודעה אינו זמין בתצוגה הזאת.</p>}
            {m.text && !readOnlyKind(m.kind) && (
              <p className="message-text" dir="auto">
                {m.text}
              </p>
            )}
          </>
        )}
        <div className="bubble-meta">
          {m.edited && <span>נערכה</span>}
          <time dateTime={new Date(m.time).toISOString()}>{time(m.time)}</time>
          {m.fromMe && (
            <span
              title={statusTitle[m.status]}
              aria-label={statusTitle[m.status]}
              className={'receipt ' + m.status}
            >
              {m.status === 'read' || m.status === 'delivered' ? (
                <CheckCheck size={15} />
              ) : m.status === 'sent' ? (
                <Check size={15} />
              ) : m.status === 'pending' ? (
                <LoaderCircle className="spin" size={12} />
              ) : (
                <AlertCircle size={13} />
              )}
            </span>
          )}
          {m.status === 'failed' && m.retrySafe === true && !!m.clientId && m.authorUserId === userId && m.kind === 'text' && (
            <button className="retry" onClick={onRetry}>
              ניסיון נוסף
            </button>
          )}
        </div>
        {m.reactions.length > 0 && (
          <div className="reactions">
            {m.reactions.map((r) => (
              <button
                key={r.emoji}
                disabled={!caps.reactions || m.actions?.reactions===false}
                className={r.mine ? 'mine' : ''}
                aria-label={`תגובה ${r.emoji}, ${r.count}`}
                onClick={() => onReaction(r.mine ? '' : r.emoji)}
              >
                {r.emoji}
                {r.count > 1 && <small>{r.count}</small>}
              </button>
            ))}
          </div>
        )}
        {menu && (
          <MessageMenu
            userId={userId}
            isParent={isParent}
            message={m}
            caps={caps}
            onClose={onMenu}
            onReply={onReply}
            onReaction={onReaction}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        )}
      </div>
    </article>
  );
}
