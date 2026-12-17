import { useEffect, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { shownError, type ShownError } from '../api';
import { ChildAccessSettings } from '../ChildAccessSettings';
import type { ActionOutcome, ChildAccessChange } from '../childManagementState';
import { InlineError } from '../ErrorReference';
import type { familyProgress } from '../FamilyProgress';
import { Button, Dialog, EmptyState, Field, IconButton, Sheet, Switch, useToast } from '../ui';
import { checkWord, deleteChild, saveSafety, type SafetyEntry } from './familyApi';
import { chatCount } from './format';
import { IdentitySettings } from './IdentitySettings';
import type { FamilyFeatures } from './Parent';

type Child = ReturnType<typeof familyProgress>['children'][number];

export function ChildAccount({ child, busy, stale, features, onSettings, onAccess, onIdentity, onDeleted }: {
  child: Child; busy: boolean; stale: boolean; features: FamilyFeatures;
  onSettings: (id: string, mode: 'profile' | 'password') => void; onAccess: (change: ChildAccessChange) => Promise<ActionOutcome>;
  onIdentity: (childId: string, label: string) => Promise<void>; onDeleted: () => void;
}) {
  const [signature, setSignature] = useState(false), [deleting, setDeleting] = useState(false);
  const disabled = busy || stale;
  // Only a list that was really read can be edited: saving over an unread one would erase it.
  const safety = features.safety && (features.safety.children.find(entry => entry.childId === child.id) ?? { childId: child.id, enabled: false, words: [] });
  return <div className="child-account">
    <ul className="parent-card kv-rows">
      <li><span className="kv-rows__text"><strong>שם</strong><small dir="auto">{child.name}</small></span>
        <Button disabled={disabled} onClick={() => onSettings(child.id, 'profile')}>שינוי השם</Button></li>
      <li><span className="kv-rows__text"><strong>סיסמה</strong><small>הסיסמה לכניסה בטאבלט, לא הסיסמה שלך</small></span>
        <Button disabled={disabled} onClick={() => onSettings(child.id, 'password')}>איפוס הסיסמה</Button></li>
      <li><span className="kv-rows__text"><strong>חתימה בהודעות</strong><small dir="auto">{child.senderLabel ? `${child.senderLabel}: …` : 'בלי חתימה'}</small></span>
        <Button disabled={disabled} onClick={() => setSignature(true)}>עריכת החתימה</Button></li>
    </ul>
    {safety ? <WordAlerts key={child.id} child={child} entry={safety} disabled={disabled} onSaved={features.refresh}/>
      : <section className="parent-section" aria-labelledby="word-alerts-title">
          <h2 id="word-alerts-title" className="parent-subhead">התראות על מילים</h2>
          {features.failed
            ? <EmptyState tone="error" text="לא הצלחנו לטעון את הגדרות ההתראות." action={<Button onClick={features.refresh}>ניסיון נוסף</Button>}/>
            : <p className="parent-card t-small t-muted" role="status">טוענים…</p>}
        </section>}
    <ChildAccessSettings child={child} disabled={disabled} stale={stale} onChange={onAccess}/>
    <section className="parent-section" aria-labelledby="delete-child-title">
      <h2 id="delete-child-title" className="parent-subhead">מחיקה</h2>
      <Button variant="danger" block icon={<Trash2 aria-hidden/>} disabled={disabled} onClick={() => setDeleting(true)}>מחיקת החשבון של <bdi>{child.name}</bdi></Button>
    </section>
    <Sheet open={signature} onClose={() => setSignature(false)} title="חתימה אוטומטית להודעות">
      <IdentitySettings key={child.id} childId={child.id} disabled={disabled} value={child.senderLabel || ''}
        onSave={label => onIdentity(child.id, label)}/>
    </Sheet>
    <DeleteChildDialog open={deleting} child={child} onClose={() => setDeleting(false)} onDeleted={() => { setDeleting(false); onDeleted(); }}/>
  </div>;
}

/** On/off, the word list as chips, and what the child sees. Each change saves at once; a
 * failed save puts the previous value back and says why under the control. */
export function WordAlerts({ child, entry, disabled, onSaved }: { child: { id: string; name: string }; entry: SafetyEntry; disabled: boolean; onSaved: () => void }) {
  const [value, setValue] = useState(entry), [saving, setSaving] = useState(false), [error, setError] = useState<ShownError | null>(null);
  const [word, setWord] = useState(''), [wordError, setWordError] = useState<string | null>(null);
  useEffect(() => { if (!saving) setValue(entry); }, [entry.enabled, entry.words.join('\n')]);
  const save = async (next: SafetyEntry, previous: SafetyEntry) => {
    setValue(next); setSaving(true); setError(null);
    try { setValue(await saveSafety(child.id, { enabled: next.enabled, words: next.words })); onSaved(); return true; }
    catch (e) {
      setValue(previous);
      setError(shownError(e));
      return false;
    } finally { setSaving(false); }
  };
  const add = async () => {
    const problem = checkWord(word, value.words);
    if (problem) { setWordError(problem); return; }
    if (await save({ ...value, words: [...value.words, word.normalize('NFKC').trim()] }, value)) setWord('');
  };
  return <section className="parent-section word-alerts" aria-labelledby="word-alerts-title">
    <h2 id="word-alerts-title" className="parent-subhead">התראות על מילים</h2>
    <div className="parent-card">
      <Switch label="התראה כשמופיעה מילה מהרשימה" checked={value.enabled} busy={saving} disabled={disabled}
        description={<>ההתראה מגיעה רק אליך. <bdi>{child.name}</bdi> רואים בטאבלט שההתראות פועלות, אבל לא את הרשימה.</>}
        error={error ? <>{error.text}</> : undefined}
        onChange={enabled => void save({ ...value, enabled }, value)}/>
      <ul className="word-chips" aria-label="המילים ברשימה">
        {value.words.map(item => <li key={item} className="word-chip"><bdi>{item}</bdi>
          <IconButton label={`הסרת המילה ${item}`} disabled={disabled || saving}
            onClick={() => void save({ ...value, words: value.words.filter(other => other !== item) }, value)}><X aria-hidden/></IconButton></li>)}
        {!value.words.length && <li className="t-small t-muted">עוד אין מילים ברשימה.</li>}
      </ul>
      <form className="word-alerts__add" onSubmit={event => { event.preventDefault(); void add(); }}>
        <Field label="מילה חדשה" value={word} maxLength={60} error={wordError ?? undefined} autoComplete="off"
          hint={`${value.words.length} מתוך 200 מילים`} onChange={event => { setWord(event.target.value); setWordError(null); }}/>
        <Button type="submit" disabled={disabled || !word.trim()} loading={saving}>הוספה</Button>
      </form>
      <p className="t-small t-muted">ההתראה מגיעה לכאן, ל״התראות״. אף אחד בשיחה לא יודע עליה.</p>
    </div>
  </section>;
}

/** Deleting one child: the consequences as a list, the parent's password and an
 * acknowledgement before the danger button works. Family messages and siblings stay. */
export function DeleteChildDialog({ open, child, onClose, onDeleted }: {
  open: boolean; child: Child; onClose: () => void; onDeleted: () => void;
}) {
  const [password, setPassword] = useState(''), [ack, setAck] = useState(false), [working, setWorking] = useState(false);
  const [error, setError] = useState<ShownError | null>(null), [missing, setMissing] = useState(false);
  const toast = useToast();
  useEffect(() => { if (open) { setPassword(''); setAck(false); setError(null); setMissing(false); } }, [open, child.id]);
  const submit = async () => {
    if (working) return;
    if (!password) { setMissing(true); return; }
    setWorking(true); setError(null);
    try {
      await deleteChild(child.id, password);
      toast.show({ message: `החשבון של ${child.name} נמחק.` });
      onDeleted();
    } catch (e) {
      setError(shownError(e));
    } finally { setWorking(false); }
  };
  return <Dialog open={open} destructive onClose={() => { if (!working) onClose(); }} title={<>למחוק את החשבון של <bdi>{child.name}</bdi>?</>}
    acknowledge={{ label: 'הבנתי שזה סופי', checked: ack, onChange: setAck }}
    actions={<>
      <Button disabled={working} onClick={onClose}>ביטול</Button>
      <Button variant="danger-solid" data-requires-ack loading={working} onClick={() => void submit()}>מחיקת החשבון</Button>
    </>}>
    <p>אי אפשר לבטל את זה.</p>
    <ul>
      <li><bdi>{child.name}</bdi> ייצאו מיד מכל מכשיר, והשם והסיסמה לא יעבדו יותר.</li>
      <li>ההרשאות לשיחות ({chatCount(child.groups.length)}), הגדרות הזמן וההתראות יימחקו.</li>
      <li>השיחות עצמן נשארות ב־WhatsApp שלך. הילדים האחרים לא מושפעים.</li>
    </ul>
    <form onSubmit={event => { event.preventDefault(); if (ack) void submit(); }}>
      <Field label="הסיסמה שלך, לאישור" type="password" autoComplete="current-password" value={password}
        error={missing && !password ? 'כתבו את הסיסמה שלכם כדי לאשר.' : undefined}
        onChange={event => { setPassword(event.target.value); setMissing(false); }}/>
    </form>
    <InlineError error={error}/>
  </Dialog>;
}
