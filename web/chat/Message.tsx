import React, { useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, AtSign, Check, CheckCheck, Clock3, Download, FileText, Forward, MoreHorizontal, Play, VideoOff, VolumeX } from 'lucide-react';
import type { Capabilities } from '../../src/connectors/types';
import { readOnlyKind } from '../../src/rich-content';
import type { PublicMessage } from '../../src/service';
import { MessageImage } from '../MessageImage';
import { PollMessage } from '../PollMessage';
import { SharedContentMessage } from '../SharedContentMessage';
import { cx } from '../ui';
import { accountUrl } from '../api';
import { fullTime, mentionsMe, type ConversationMessage } from './conversationLayout';
import { RichText } from './RichText';
import { time } from './shared';

const mediaName: Record<string, string> = { image: 'התמונה', video: 'הסרטון', audio: 'ההקלטה', document: 'הקובץ', sticker: 'המדבקה' };
/** Missing media cannot be told apart from media still on its way (the server retries
 * transient failures), so the copy says both, plainly. */
const mediaMissing: Record<string, string> = {
  image: 'התמונה לא נשמרה כאן. אולי תגיע בהמשך, ואולי היא כבר לא זמינה.',
  sticker: 'המדבקה לא נשמרה כאן. אולי תגיע בהמשך, ואולי היא כבר לא זמינה.',
  audio: 'ההקלטה לא נשמרה כאן. אולי תגיע בהמשך, ואולי היא כבר לא זמינה.',
  video: 'הסרטון לא נשמר כאן. אולי יגיע בהמשך, ואולי הוא כבר לא זמין.',
  document: 'הקובץ לא נשמר כאן. אולי יגיע בהמשך, ואולי הוא כבר לא זמין.',
};
export const mediaUrl = (group: string, m: PublicMessage) =>
  m.mediaId ? accountUrl(`/api/groups/${encodeURIComponent(group)}/media/${encodeURIComponent(m.mediaId)}`) : null;

/** Long-press (touch), right-click and Shift+F10 / the menu key open the message menu. */
function useMenuGestures(open: (anchor: HTMLElement) => void, enabled: boolean) {
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const cancel = () => { if (press.current) clearTimeout(press.current.timer); press.current = null; };
  if (!enabled) return {};
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== 'touch') return;
      const target = e.currentTarget;
      cancel();
      press.current = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { press.current = null; open(target); }, 500) };
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      // Links and media keep the browser's own menu (copy link, save image).
      if ((e.target as Element).closest('a, video, audio')) return;
      e.preventDefault();
      cancel();
      open(e.currentTarget);
    },
  };
}

function Receipt({ status }: { status: PublicMessage['status'] }) {
  const labels: Record<string, string> = {
    sent: 'נשלחה', pending: 'נשלחת עכשיו', delivered: 'נמסרה', read: 'נקראה',
    failed: 'לא נשלחה', unknown: 'לא ברור אם נשלחה',
  };
  const icon = status === 'read' || status === 'delivered' ? <CheckCheck size={16} />
    : status === 'sent' ? <Check size={16} />
      : status === 'pending' ? <Clock3 size={14} />
        : status === 'unknown' ? <AlertTriangle size={14} /> : <AlertCircle size={14} />;
  return <span className={'cv-receipt is-' + status} role="img" aria-label={labels[status] ?? labels.unknown} title={labels[status] ?? labels.unknown}>{icon}</span>;
}

function MediaProblem({ kind, failed, onRetry }: { kind: string; failed?: boolean; onRetry?: () => void }) {
  const name = mediaName[kind] ?? 'המדיה';
  return (
    <div className="cv-media-problem" role="status" dir="auto">
      {kind === 'video' ? <VideoOff size={20} aria-hidden="true" /> : kind === 'audio' ? <VolumeX size={20} aria-hidden="true" /> : <AlertCircle size={20} aria-hidden="true" />}
      <span>
        {failed ? `לא הצלחנו לטעון את ${name}.` : mediaMissing[kind] ?? 'המדיה לא נשמרה כאן.'}
      </span>
      {failed && onRetry && <button type="button" className="cv-text-button" onClick={onRetry}>לנסות שוב</button>}
    </div>
  );
}

function PlayableMedia({ kind, url }: { kind: 'video' | 'audio'; url: string }) {
  const [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  if (failed) return <MediaProblem kind={kind} failed onRetry={() => { setFailed(false); setAttempt((a) => a + 1); }} />;
  const src = attempt ? `${url}?retry=${attempt}` : url;
  return kind === 'video'
    ? <video className="cv-video" controls preload="metadata" playsInline src={src} onError={() => setFailed(true)} />
    : <audio className="cv-audio" controls preload="metadata" src={src} onError={() => setFailed(true)} />;
}

export type MessageProps = {
  userId: string;
  message: ConversationMessage;
  group: string;
  caps: Partial<Capabilities>;
  /** Sender names show in group chats only, on the first message of a run. */
  showSender: boolean;
  first: boolean;
  last: boolean;
  query?: string;
  /** The message the menu is open for (accent ring). */
  menuOpen: boolean;
  /** Rings the message after a jump (quote, search, gallery). */
  flash?: boolean;
  onOpenMenu: (anchor: HTMLElement) => void;
  onQuote: (id: string) => Promise<boolean>;
  onOpenMedia: (id: string) => void;
  onReaction: (emoji: string) => void;
  onRetry: () => void;
  /** Votes for the family account on this poll ([] withdraws). Resolves true when sent. */
  onVote?: (options: number[]) => Promise<boolean>;
};

export function Message({
  userId, message: m, group, caps, showSender, first, last, query = '', menuOpen, flash = false, onOpenMenu, onQuote, onOpenMedia, onReaction, onRetry, onVote,
}: MessageProps) {
  const url = mediaUrl(group, m);
  const [quoteLost, setQuoteLost] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const actionable = !m.deleted && !readOnlyKind(m.kind);
  const gestures = useMenuGestures(onOpenMenu, actionable);
  const bubble = useRef<HTMLDivElement>(null);
  const mediaKind = m.kind === 'image' || m.kind === 'video' || m.kind === 'audio' || m.kind === 'document' || m.kind === 'sticker';
  const sticker = m.kind === 'sticker' && !!url && !m.deleted;
  const mentioned = mentionsMe(m);
  // A forward is retried from the original message, never by sending its text as a new one.
  const retryable = m.retrySafe === true && !!m.clientId && m.authorUserId === userId && m.kind === 'text' && !m.forwarded;
  return (
    <article
      data-local-unread-id={!m.fromMe && !m.deleted ? m.id : undefined}
      data-message-id={m.id}
      tabIndex={-1}
      className={cx('cv-row', m.fromMe ? 'is-own' : 'is-other', first && 'is-first', last && 'is-last', flash && 'is-flash')}
      aria-label={`${m.fromMe ? 'אני' : m.sender}, ${fullTime(m.time)}${m.forwarded && !m.deleted ? ', הועברה' : ''}${mentioned ? ', הזכירו אותך' : ''}`}
      // Shift+F10 or the menu key, from the focused message or anything inside it.
      onKeyDown={actionable ? (e) => {
        if (((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') && bubble.current) {
          e.preventDefault();
          onOpenMenu(bubble.current);
        }
      } : undefined}
    >
      <div ref={bubble} className={cx('cv-bubble', sticker && 'is-sticker', menuOpen && 'is-menu-target', m.status === 'failed' && 'is-failed', m.status === 'unknown' && 'is-uncertain')} {...gestures}>
        {showSender && !m.fromMe && <b className="cv-sender" dir="auto">{m.sender}</b>}
        {m.forwarded && !m.deleted && <span className="cv-forwarded"><Forward size={14} className="flip" aria-hidden="true" />הועברה</span>}
        {mentioned && <span className="cv-mentioned"><AtSign size={14} aria-hidden="true" />הזכירו אותך</span>}
        {m.reply && !m.deleted && (
          m.reply.available === false || quoteLost
            ? <div className="cv-quote is-lost"><span>ההודעה המקורית לא זמינה</span></div>
            : <button type="button" className="cv-quote" onClick={async () => { if (!(await onQuote(m.reply!.id))) setQuoteLost(true); }}
                aria-label={`מעבר להודעה של ${m.reply.sender}: ${m.reply.text}`}>
                <b dir="auto">{m.reply.sender}</b>
                <span dir="auto">{m.reply.text || 'הודעה'}</span>
              </button>
        )}
        {m.deleted ? (
          <p className="cv-deleted">ההודעה נמחקה</p>
        ) : (
          <>
            {(m.kind === 'contact' || m.kind === 'location' || m.kind === 'interactive') && <SharedContentMessage text={m.text} />}
            {m.kind === 'poll' && <PollMessage question={m.text} options={m.poll?.options} results={m.pollResults} vote={m.pollVote}
              onVote={caps.polls?.vote && (!m.fromMe || m.status === 'sent' || m.status === 'delivered' || m.status === 'read') ? onVote : undefined} />}
            {url && (m.kind === 'image' || m.kind === 'sticker') && (
              <MessageImage key={url} url={url} sticker={m.kind === 'sticker'} alt={m.kind === 'sticker' ? 'מדבקה' : m.text || 'תמונה שנשלחה בשיחה'}
                onOpen={m.kind === 'image' ? () => onOpenMedia(m.id) : undefined} />
            )}
            {url && (m.kind === 'video' || m.kind === 'audio') && <PlayableMedia key={url} kind={m.kind} url={url} />}
            {url && m.kind === 'document' && (
              <a className="cv-document" href={url} download={m.filename}>
                <FileText size={24} aria-hidden="true" />
                <span>
                  <b dir="auto">{m.filename || 'קובץ מצורף'}</b>
                  <small>לחיצה להורדה</small>
                </span>
                <Download size={20} aria-hidden="true" />
              </a>
            )}
            {!url && mediaKind && <MediaProblem kind={m.kind} />}
            {!url && !m.text && (m.kind === 'text' || m.kind === 'unsupported') && <p className="cv-media-problem" role="status" dir="auto">תוכן ההודעה אינו זמין בתצוגה הזאת.</p>}
            {m.text && !readOnlyKind(m.kind) && (
              <p className="cv-text" dir="auto"><RichText text={m.text} mentions={m.mentions} query={query} /></p>
            )}
          </>
        )}
        <div className="cv-meta">
          {m.edited && !m.deleted && <span>נערכה</span>}
          <time dateTime={new Date(m.time).toISOString()} title={fullTime(m.time)}>{time(m.time)}</time>
          {m.fromMe && <Receipt status={m.status} />}
        </div>
        {m.fromMe && m.status === 'failed' && (
          <div className="cv-send-problem is-failed" role="status" dir="auto">
            <span>{retryable ? 'לא נשלחה, לנסות שוב?' : 'לא נשלחה.'}</span>
            {retryable && (
              <button type="button" className="cv-text-button" onClick={onRetry}>ניסיון נוסף</button>
            )}
          </div>
        )}
        {m.fromMe && m.status === 'unknown' && <div className="cv-send-problem is-uncertain" role="status" dir="auto">לא ברור אם נשלחה</div>}
        {m.reactions.length > 0 && (
          <div className="cv-reactions">
            {m.reactions.map((r) => (
              <button
                type="button"
                key={r.emoji}
                disabled={!caps.reactions || m.actions?.reactions === false}
                className={r.mine ? 'is-mine' : ''}
                aria-pressed={r.mine}
                aria-label={`תגובה ${r.emoji}, ${r.count}${r.mine ? ', שלי' : ''}`}
                onClick={() => onReaction(r.mine ? '' : r.emoji)}
              >
                {r.emoji}
                {r.count > 1 && <small>{r.count}</small>}
              </button>
            ))}
          </div>
        )}
      </div>
      {actionable && (
        <button type="button" ref={menuButton} className="cv-more" aria-label="פעולות בהודעה" title="פעולות בהודעה"
          aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => onOpenMenu(menuButton.current!)}>
          <MoreHorizontal size={20} aria-hidden="true" />
        </button>
      )}
    </article>
  );
}

/** 2 to 4 plain media items from one run in one bubble; "+N" on the fourth tile. Each
 * tile is its own message: it opens the viewer, and long-press or right-click opens that
 * message's menu. */
export function MediaGrid({ messages, group, showSender, first, last, menuFor, onOpenMenu, onOpenMedia }: {
  messages: PublicMessage[];
  group: string;
  showSender: boolean;
  first: boolean;
  last: boolean;
  menuFor: string | null;
  onOpenMenu: (message: PublicMessage, anchor: HTMLElement) => void;
  onOpenMedia: (id: string) => void;
}) {
  const head = messages[0], tail = messages[messages.length - 1];
  const shown = messages.slice(0, 4), more = messages.length - 4;
  return (
    <div className={cx('cv-row', head.fromMe ? 'is-own' : 'is-other', first && 'is-first', last && 'is-last')}>
      <div className={cx('cv-bubble', 'is-grid', menuFor && messages.some((m) => m.id === menuFor) && 'is-menu-target')}>
        {showSender && !head.fromMe && <b className="cv-sender" dir="auto">{head.sender}</b>}
        <div className={'cv-grid is-' + Math.min(4, messages.length)}>
          {shown.map((m, i) => <GridTile key={m.id} message={m} group={group} extra={i === 3 ? messages.slice(4) : []}
            onOpenMenu={(a) => onOpenMenu(m, a)} onOpen={() => onOpenMedia(m.id)} />)}
        </div>
        <div className="cv-meta">
          <time dateTime={new Date(tail.time).toISOString()} title={fullTime(tail.time)}>{time(tail.time)}</time>
          {tail.fromMe && <Receipt status={tail.status} />}
        </div>
      </div>
    </div>
  );
}

function GridTile({ message: m, group, extra, onOpenMenu, onOpen }: {
  message: PublicMessage; group: string; extra: PublicMessage[]; onOpenMenu: (anchor: HTMLElement) => void; onOpen: () => void;
}) {
  const more = extra.length;
  const url = mediaUrl(group, m)!;
  const [failed, setFailed] = useState(false);
  const gestures = useMenuGestures(onOpenMenu, true);
  return (
    <button type="button" className="cv-tile" data-message-id={m.id} data-local-unread-id={!m.fromMe ? m.id : undefined}
      aria-label={(m.kind === 'video' ? 'סרטון' : 'תמונה') + (more ? `, ועוד ${more}` : '') + ', פתיחה במסך מלא'} onClick={onOpen} {...gestures}>
      {failed ? <AlertCircle size={20} aria-hidden="true" />
        : m.kind === 'video'
          ? <><video src={url + '#t=0.1'} preload="metadata" muted playsInline tabIndex={-1} onError={() => setFailed(true)} /><span className="cv-tile__play" aria-hidden="true"><Play size={20} /></span></>
          : <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} />}
      {more > 0 && <span className="cv-tile__more" aria-hidden="true">+{more}</span>}
      {/* Items behind "+N" are seen with this tile (local unread), and can be jumped to. */}
      {extra.map((x) => <span key={x.id} className="cv-tile__seen" data-message-id={x.id} data-local-unread-id={!x.fromMe ? x.id : undefined} />)}
    </button>
  );
}
