import React, { useState } from 'react';
import { accountUrl } from './api';
import { avatarTint } from './ui/Display';

/** Same-origin image only. Decorative: the adjacent group title supplies its name.
 * retryKey changes only on explicit refresh/connection transitions, never a timer.
 * With `kind`, it is the 0.8 avatar: a leaf for a group, a circle for a person, tinted
 * from the chat id. Without it, the caller's own `className` styles it (older screens).
 */
export function GroupAvatar({ groupId, title, className, retryKey, kind, size = 'md' }: {
  groupId: string; title: string; className?: string; retryKey?: string | number;
  kind?: 'group' | 'person'; size?: 'sm' | 'md' | 'lg';
}) {
  const url = accountUrl(`/api/groups/${encodeURIComponent(groupId)}/photo` +
    (retryKey === undefined ? '' : `?v=${encodeURIComponent(String(retryKey))}`));
  const classes = kind
    ? `y-avatar y-avatar--${kind} y-avatar--${size} y-avatar--t${avatarTint(groupId)}${className ? ' ' + className : ''}`
    : className || 'avatar av-0';
  // Remount just the image state on explicit revisions, including A → B → A.
  return <AvatarImage key={url} url={url} title={title} className={classes} />;
}
function AvatarImage({ url, title, className }: { url: string; title: string; className: string }) {
  const [failed, setFailed] = useState(false);
  return <span className={className + ' group-avatar'} aria-hidden="true">
    <span>{Array.from(title.trim())[0] ?? ''}</span>
    {!failed && <img src={url} alt="" loading="lazy" decoding="async"
      referrerPolicy="no-referrer" onError={() => setFailed(true)} />}
  </span>;
}
