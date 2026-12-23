import React, { type RefObject } from 'react';
import { BellPlus, Copy, Eye, Forward, Pencil, Reply, Trash2 } from 'lucide-react';
import type { Capabilities } from '../../src/connectors/types';
import type { PublicMessage } from '../../src/service';
import { Menu, type MenuItem } from '../ui';

const emojiChoices = ['💚', '❤️', '👍', '😂', '😮', '🙏'];

/** Who may do what with one message. Pure, so the rules are tested without a browser. */
export function messageActions(m: PublicMessage, caps: Partial<Capabilities>, viewer: { userId: string; isParent: boolean; showParent: boolean; missed?: boolean }, now = Date.now()) {
  const mine = m.fromMe && (viewer.isParent || m.authorUserId === viewer.userId);
  return {
    react: !!caps.reactions && m.actions?.reactions !== false,
    reply: !!caps.reply && m.actions?.reply !== false,
    copy: !!m.text && m.kind !== 'poll',
    // The server decides (settled, a kind the provider forwards, no mentions); the menu only follows.
    forward: !!caps.forward && m.actions?.forward === true,
    showParent: !viewer.isParent && viewer.showParent,
    // A child's own words too: distress is often written, not received.
    missed: viewer.isParent && !!viewer.missed && !!m.text && !(m.fromMe && (!m.authorUserId || m.authorUserId === viewer.userId)),
    edit: mine && m.kind === 'text' && !!caps.edit && m.actions?.edit !== false && now - m.time < (caps.editWindowMs || 0),
    delete: mine && !!caps.delete && m.actions?.delete !== false,
  };
}

/** The message menu (§5.2): a reaction row, then Reply, Forward, Copy, Show my parent, Edit and
 * Delete (last, in danger). A popover clamped to the viewport, or a sheet on phones. */
export function MessageMenu({
  open, anchor, userId, isParent, showParent, missed, message: m, caps, onClose, onReply, onForward, onReaction, onCopy, onShowParent, onMissed, onEdit, onDelete,
}: {
  open: boolean;
  anchor: RefObject<HTMLElement | null>;
  userId: string;
  isParent: boolean;
  /** The server offers "show my parent" (a child only). */
  showParent: boolean;
  /** The local message check is on, so a parent can point out what it missed. */
  missed: boolean;
  message: PublicMessage | null;
  caps: Partial<Capabilities>;
  onClose: () => void;
  onReply: () => void;
  onForward: () => void;
  onReaction: (e: string) => void;
  onCopy: () => void;
  onShowParent: () => void;
  onMissed: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  if (!m) return null;
  const can = messageActions(m, caps, { userId, isParent, showParent, missed });
  const mine = new Set(m.reactions.filter((r) => r.mine).map((r) => r.emoji));
  const items: MenuItem[] = [];
  if (can.reply) items.push({ id: 'reply', label: 'תשובה', icon: <Reply className="flip" />, onSelect: onReply });
  if (can.forward) items.push({ id: 'forward', label: 'העברה', icon: <Forward className="flip" />, onSelect: onForward });
  if (can.copy) items.push({ id: 'copy', label: 'העתקה', icon: <Copy />, onSelect: onCopy });
  if (can.showParent) items.push({ id: 'parent', label: 'להראות להורה', icon: <Eye />, onSelect: onShowParent });
  if (can.missed) items.push({ id: 'missed', label: 'היה צריך להתריע', icon: <BellPlus />, onSelect: onMissed });
  if (can.edit) items.push({ id: 'edit', label: 'עריכה', icon: <Pencil />, onSelect: onEdit });
  if (can.delete) items.push({ id: 'delete', label: 'מחיקה לכולם', icon: <Trash2 />, onSelect: onDelete, danger: true });
  return (
    <Menu
      open={open}
      onClose={onClose}
      anchor={anchor}
      label={m.fromMe ? 'הודעה שלי' : `הודעה מ${m.sender}`}
      className="cv-menu"
      items={items}
      header={can.react ? (
        <div className="cv-menu__reactions" role="menu" aria-orientation="horizontal" aria-label="תגובה מהירה">
          {emojiChoices.map((e) => (
            <button type="button" role="menuitem" tabIndex={-1} key={e} aria-label={mine.has(e) ? `ביטול התגובה ${e}` : 'תגובה ' + e}
              className={mine.has(e) ? 'is-mine' : undefined}
              onClick={() => { onClose(); onReaction(mine.has(e) ? '' : e); }}>
              {e}
            </button>
          ))}
        </div>
      ) : undefined}
    />
  );
}
