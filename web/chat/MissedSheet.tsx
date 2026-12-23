import { useEffect, useState } from 'react';
import type { PublicMessage } from '../../src/service';
import { reportMissed, worryNames, type WorryLabel } from '../parent/familyApi';
import { Button, Sheet, useToast } from '../ui';

/** A parent points out a message the local check should have told them about. */
export function MissedSheet({ groupId, message, onClose, onError }: { groupId: string; message: PublicMessage | null; onClose: () => void; onError: (error: unknown) => void }) {
  const [saving, setSaving] = useState<WorryLabel | null>(null), toast = useToast();
  useEffect(() => setSaving(null), [message?.id]);
  const save = async (kind: WorryLabel) => {
    if (!message) return;
    setSaving(kind);
    try {
      await reportMissed(groupId, message.id, kind);
      toast.show({ message: 'נשמר במחשב שבבית.', action: { label: 'ביטול', onAction: () => { reportMissed(groupId, message.id, 'none').catch(onError); } } });
    } catch (error) { onError(error); } finally { setSaving(null); onClose(); }
  };
  return <Sheet open={!!message} onClose={onClose} title="על מה היינו צריכים להתריע?">
    <div className="missed-kinds">{(Object.keys(worryNames) as WorryLabel[]).map(kind =>
      <Button key={kind} block loading={saving === kind} disabled={saving !== null} onClick={() => void save(kind)}>{worryNames[kind]}</Button>)}</div>
    <p className="t-small t-muted">הסימון נשמר רק במחשב שבבית ועוזר לכם לראות כמה הבדיקה מפספסת. אף אחד בשיחה לא יודע.</p>
  </Sheet>;
}
