import React, { useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Eye, FileText, Link2, Reply, X } from 'lucide-react';
import type { PublicMessage } from '../../src/service';
import { IconButton, Sheet, TabPanel, Tabs, useLayer } from '../ui';
import { fullTime, isVisualMedia, linkLabel, messageLinks, monthLabel } from './conversationLayout';
import { mediaUrl } from './Message';

/** Full-screen viewer (§4 Media gallery and viewer). Arrow keys (direction-aware), Home and
 * End move; Escape or back closes and focus returns to the item that opened it. Swipe moves
 * on touch; double-click or double-tap zooms. */
export function MediaViewer({ items, index, group, onIndex, onClose, onReply, onShowParent }: {
  items: PublicMessage[];
  index: number;
  group: string;
  onIndex: (index: number) => void;
  onClose: () => void;
  onReply?: (m: PublicMessage) => void;
  onShowParent?: (m: PublicMessage) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [zoom, setZoom] = useState(false), [failed, setFailed] = useState<string | null>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const m = items[index];
  useLayoutEffect(() => {
    const d = ref.current!;
    if (!d.open) { try { d.showModal(); } catch { d.setAttribute('open', ''); } }
    return () => { if (d.open) d.close(); };
  }, []);
  useLayer({ open: true, onClose, ref });
  useLayoutEffect(() => { setZoom(false); }, [index]);
  if (!m) return null;
  const rtl = () => getComputedStyle(ref.current!).direction === 'rtl';
  const go = (to: number) => { if (to >= 0 && to < items.length) onIndex(to); };
  const url = mediaUrl(group, m)!;
  const count = `${index + 1} מתוך ${items.length}`;
  return (
    <dialog
      ref={ref}
      className="cv-viewer"
      aria-modal="true"
      aria-label={`מדיה מ${m.fromMe ? 'אני' : m.sender}, ${count}`}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onKeyDown={(e) => {
        const forward = rtl() ? 'ArrowLeft' : 'ArrowRight', back = rtl() ? 'ArrowRight' : 'ArrowLeft';
        if (e.key === forward) { e.preventDefault(); go(index + 1); }
        else if (e.key === back) { e.preventDefault(); go(index - 1); }
        else if (e.key === 'Home') { e.preventDefault(); go(0); }
        else if (e.key === 'End') { e.preventDefault(); go(items.length - 1); }
      }}
    >
      <header className="cv-viewer__bar">
        <IconButton label="סגירה" onClick={onClose}><X aria-hidden /></IconButton>
        <div className="cv-viewer__who">
          <b dir="auto">{m.fromMe ? 'אני' : m.sender}</b>
          <span>{fullTime(m.time)}</span>
        </div>
        <span className="cv-viewer__count" aria-live="polite">{count}</span>
      </header>
      <div
        className="cv-viewer__stage"
        onPointerDown={(e) => { if (e.pointerType !== 'mouse') swipe.current = { x: e.clientX, y: e.clientY }; }}
        onPointerUp={(e) => {
          const s = swipe.current; swipe.current = null;
          if (!s || zoom) return;
          const dx = e.clientX - s.x;
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - s.y)) go(index + ((dx < 0) !== rtl() ? 1 : -1));
        }}
        onDoubleClick={() => setZoom((z) => !z)}
      >
        {failed === m.id ? (
          <p className="cv-viewer__problem" role="status">לא הצלחנו לטעון את {m.kind === 'video' ? 'הסרטון' : 'התמונה'}.</p>
        ) : m.kind === 'video' ? (
          <video key={url} src={url} controls playsInline autoPlay={false} onError={() => setFailed(m.id)} />
        ) : (
          <img key={url} src={url} alt={m.text || 'תמונה מהשיחה'} className={zoom ? 'is-zoomed' : undefined} onError={() => setFailed(m.id)} />
        )}
        {index > 0 && (
          <IconButton className="cv-viewer__nav is-prev" label="הקודמת" onClick={() => go(index - 1)}><ChevronLeft className="flip" aria-hidden /></IconButton>
        )}
        {index < items.length - 1 && (
          <IconButton className="cv-viewer__nav is-next" label="הבאה" onClick={() => go(index + 1)}><ChevronRight className="flip" aria-hidden /></IconButton>
        )}
      </div>
      {(m.text || onReply || onShowParent) && (
        <footer className="cv-viewer__foot">
          {m.text && <p dir="auto">{m.text}</p>}
          <div className="cv-viewer__actions">
            {onReply && <IconButton label="תשובה" onClick={() => onReply(m)}><Reply className="flip" aria-hidden /></IconButton>}
            {onShowParent && <IconButton label="להראות להורה" onClick={() => onShowParent(m)}><Eye aria-hidden /></IconButton>}
          </div>
        </footer>
      )}
    </dialog>
  );
}

const byMonth = <T,>(list: T[], time: (x: T) => number) => {
  const out: { label: string; items: T[] }[] = [];
  for (const x of list) {
    const label = monthLabel(time(x));
    if (out[out.length - 1]?.label !== label) out.push({ label, items: [] });
    out[out.length - 1].items.push(x);
  }
  return out;
};

/** Media, files and links from the loaded part of the chat, newest first, by month. */
export function MediaGallery({ open, messages, group, hasOlder, loadingOlder, onLoadOlder, onClose, onOpenMedia, onJump }: {
  open: boolean;
  messages: PublicMessage[];
  group: string;
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onClose: () => void;
  onOpenMedia: (id: string) => void;
  onJump: (id: string) => void;
}) {
  const [tab, setTab] = useState('media');
  const media = messages.filter(isVisualMedia).reverse();
  const files = messages.filter((m) => m.kind === 'document' && m.mediaId && !m.deleted).reverse();
  const links = messageLinks(messages);
  const empty = { media: 'עוד אין כאן תמונות או סרטונים.', files: 'עוד אין כאן קבצים.', links: 'עוד אין כאן קישורים.' }[tab];
  const shown = tab === 'media' ? media.length : tab === 'files' ? files.length : links.length;
  return (
    <Sheet open={open} onClose={onClose} title="מדיה, קבצים וקישורים" className="cv-gallery">
      <Tabs label="סוג התוכן" idPrefix="cv-gallery" value={tab} onChange={setTab}
        items={[{ id: 'media', label: 'מדיה' }, { id: 'files', label: 'קבצים' }, { id: 'links', label: 'קישורים' }]} />
      <TabPanel idPrefix="cv-gallery" id={tab}>
        {!shown && <p className="cv-gallery__empty">{empty}</p>}
        {tab === 'media' && byMonth(media, (m) => m.time).map((section) => (
          <section key={section.label} className="cv-gallery__month">
            <h3>{section.label}</h3>
            <div className="cv-gallery__grid">
              {section.items.map((m) => (
                <button type="button" key={m.id} className="cv-tile" onClick={() => onOpenMedia(m.id)}
                  aria-label={`${m.kind === 'video' ? 'סרטון' : 'תמונה'} מ${m.fromMe ? 'אני' : m.sender}, ${fullTime(m.time)}`}>
                  {m.kind === 'video'
                    ? <video src={mediaUrl(group, m)! + '#t=0.1'} preload="metadata" muted playsInline tabIndex={-1} />
                    : <img src={mediaUrl(group, m)!} alt="" loading="lazy" />}
                </button>
              ))}
            </div>
          </section>
        ))}
        {tab === 'files' && byMonth(files, (m) => m.time).map((section) => (
          <section key={section.label} className="cv-gallery__month">
            <h3>{section.label}</h3>
            <ul className="cv-gallery__list">
              {section.items.map((m) => (
                <li key={m.id}>
                  <a className="cv-gallery__row" href={mediaUrl(group, m)!} download={m.filename}>
                    <FileText aria-hidden="true" />
                    <span><b dir="auto">{m.filename || 'קובץ מצורף'}</b><small>{fullTime(m.time)}</small></span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {tab === 'links' && byMonth(links, (l) => l.message.time).map((section) => (
          <section key={section.label} className="cv-gallery__month">
            <h3>{section.label}</h3>
            <ul className="cv-gallery__list">
              {section.items.map((l, i) => (
                <li key={l.message.id + i} className="cv-gallery__link">
                  <a className="cv-gallery__row" href={l.href} target="_blank" rel="noopener noreferrer" title={l.href}>
                    <Link2 aria-hidden="true" />
                    <span><b dir="ltr">{linkLabel(l.href)}</b><small>{l.message.fromMe ? 'אני' : l.message.sender}, {fullTime(l.message.time)}</small></span>
                  </a>
                  <button type="button" className="cv-text-button" onClick={() => onJump(l.message.id)}>בשיחה</button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {hasOlder && (
          <div className="cv-gallery__more">
            <button type="button" className="cv-text-button" disabled={loadingOlder} onClick={onLoadOlder}>
              {loadingOlder ? 'טוענים…' : 'טעינת הודעות קודמות'}
            </button>
            <small>מוצג רק מה שנטען בשיחה.</small>
          </div>
        )}
      </TabPanel>
    </Sheet>
  );
}
