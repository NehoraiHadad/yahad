import React, { useState } from 'react';
import { ImageOff } from 'lucide-react';

/** An image or sticker that says so honestly when it cannot be shown, with a retry.
 * `onOpen` opens the viewer; stickers are shown as they are. */
export function MessageImage({ url, sticker, alt, onOpen }: { url: string; sticker: boolean; alt: string; onOpen?: () => void }) {
  const [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  if (failed)
    return (
      <div className="cv-media-problem" role="status" dir="auto">
        <ImageOff size={20} aria-hidden="true" />
        <span>{sticker ? 'לא הצלחנו להציג את המדבקה.' : 'לא הצלחנו לטעון את התמונה.'}</span>
        <button type="button" className="cv-text-button" onClick={() => { setFailed(false); setAttempt((a) => a + 1); }}>
          לנסות שוב
        </button>
      </div>
    );
  const src = attempt ? `${url}${url.includes('?') ? '&' : '?'}retry=${attempt}` : url;
  const img = <img src={src} loading="lazy" alt={alt} onError={() => setFailed(true)} />;
  if (sticker || !onOpen) return <span className={sticker ? 'cv-sticker' : 'cv-image'}>{img}</span>;
  return (
    <button type="button" className="cv-image" onClick={onOpen} aria-label={'פתיחה במסך מלא: ' + alt}>
      {img}
    </button>
  );
}
