import { Pencil, Reply, Trash2, X } from 'lucide-react';
import type { Capabilities } from '../../src/connectors/types';
import type { PublicMessage } from '../../src/service';

const emojiChoices = ['💚', '❤️', '👍', '😂', '✨', '🌸', '🎉', '🙏'];
export function MessageMenu({
  userId,
  isParent,
  message: m,
  caps,
  onClose,
  onReply,
  onReaction,
  onEdit,
  onDelete,
}: {
  userId: string;
  isParent: boolean;
  message: PublicMessage;
  caps: Partial<Capabilities>;
  onClose: () => void;
  onReply: () => void;
  onReaction: (e: string) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="message-actions">
      <div className="reaction-picker">
        {caps.reactions && m.actions?.reactions!==false &&
          emojiChoices.map((e) => (
            <button aria-label={'תגובה ' + e} key={e} onClick={() => onReaction(e)}>
              {e}
            </button>
          ))}
      </div>
      {caps.reply && m.actions?.reply!==false && (
        <button onClick={onReply}>
          <Reply size={16} />
          מענה
        </button>
      )}
      {m.fromMe &&
        (isParent || m.authorUserId === userId) &&
        m.kind === 'text' &&
        caps.edit &&
        m.actions?.edit!==false &&
        Date.now() - m.time < (caps.editWindowMs || 0) && (
          <button onClick={onEdit}>
            <Pencil size={16} />
            עריכה
          </button>
        )}
      {m.fromMe && (isParent || m.authorUserId === userId) && caps.delete && m.actions?.delete!==false && (
        <button className="danger-text" onClick={onDelete}>
          <Trash2 size={16} />
          מחיקה לכולם
        </button>
      )}
      <button onClick={onClose}>
        <X size={16} />
        סגירה
      </button>
    </div>
  );
}
