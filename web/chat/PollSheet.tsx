import React, { useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { pollLimits } from '../../src/poll-display';
import { api, type ApiError } from '../api';
import { newClientId } from '../clientId';
import { Banner, Button, Field, IconButton, Sheet, Switch } from '../ui';

type Draft = { question: string; options: string[]; multiple: boolean };
/** What the server and WAHA accept: the same trimmed bounds, checked before sending. */
export function pollProblems({ question, options }: Draft) {
  const q = question.trim(), filled = options.map((o) => o.trim());
  const problems: { question?: string; options: (string | undefined)[]; list?: string } = { options: filled.map(() => undefined) };
  if (!q) problems.question = 'כתבו שאלה.';
  else if (q.length > pollLimits.question) problems.question = `השאלה ארוכה מדי: עד ${pollLimits.question} תווים.`;
  filled.forEach((o, i) => {
    if (!o) problems.options[i] = 'כתבו אפשרות, או הסירו את השורה.';
    else if (o.length > pollLimits.option) problems.options[i] = `עד ${pollLimits.option} תווים לאפשרות.`;
    else if (filled.indexOf(o) !== i) problems.options[i] = 'האפשרות הזאת כבר ברשימה.';
  });
  if (filled.length < pollLimits.minOptions) problems.list = `צריך לפחות ${pollLimits.minOptions} אפשרויות.`;
  const valid = !problems.question && !problems.list && problems.options.every((p) => !p);
  return { valid, problems, question: q, options: filled };
}

/** What a poll is sent as: every field the server's send identity covers (src/send-outcome.ts
 * sendRequestHash: the question, the options and whether several answers are allowed). Two drafts
 * with the same identity are the same send; any other is a new one. */
export function pollIdentity(draft: Draft) {
  const { question, options } = pollProblems(draft);
  return JSON.stringify({ question, options, multiple: draft.multiple });
}

/** Writes a new poll: a question, 2-12 options and whether several answers are allowed.
 * One send per poll identity: an unchanged poll keeps its identity, so trying again after an
 * unclear result cannot create a second poll. */
export function PollSheet({ open, group, senderLabel, onClose, onSent, onError }: {
  open: boolean;
  group: string;
  /** A child's name, shown at the start of the question. */
  senderLabel?: string;
  onClose: () => void;
  onSent: () => void;
  onError: (error: unknown) => void;
}) {
  const [draft, setDraft] = useState<Draft>({ question: '', options: ['', ''], multiple: false });
  const [checked, setChecked] = useState(false), [busy, setBusy] = useState(false), [unclear, setUnclear] = useState(false);
  const id = useRef(newClientId()), sentAs = useRef('');
  const first = useRef<HTMLInputElement>(null), rows = useRef<(HTMLInputElement | null)[]>([]);
  const result = pollProblems(draft);
  const change = (next: Draft) => {
    setDraft(next);
    // A changed poll is a new send.
    if (sentAs.current && sentAs.current !== pollIdentity(next)) { id.current = newClientId(); sentAs.current = ''; setUnclear(false); }
  };
  const close = () => { if (!busy) onClose(); };
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setChecked(true);
    if (!result.valid || busy) {
      const bad = result.problems.question ? first.current : rows.current[result.problems.options.findIndex(Boolean)];
      bad?.focus();
      return;
    }
    setBusy(true); setUnclear(false);
    sentAs.current = pollIdentity(draft);
    try {
      await api(`/groups/${encodeURIComponent(group)}/polls`, 'POST',
        { clientId: id.current, name: result.question, options: result.options, multiple: draft.multiple });
      setDraft({ question: '', options: ['', ''], multiple: false });
      setChecked(false); id.current = newClientId(); sentAs.current = '';
      onSent(); onClose();
    } catch (error) {
      const code = (error as ApiError).code;
      if ((error as ApiError).sendOutcome !== 'not_submitted' && (code === 'SEND_UNCERTAIN' || code === 'SEND_PENDING' || code === 'UNREADABLE_RESPONSE'))
        setUnclear(true);
      onError(error);
    } finally { setBusy(false); }
  };
  const setOption = (index: number, value: string) => change({ ...draft, options: draft.options.map((o, i) => (i === index ? value : o)) });
  return (
    <Sheet open={open} onClose={close} title="סקר חדש" initialFocus={first}
      footer={<Button variant="primary" size="lg" block loading={busy} onClick={() => void submit()}>שליחת הסקר</Button>}>
      <form className="poll-form" onSubmit={submit} noValidate>
        <Field ref={first} label="השאלה" dir="auto" value={draft.question} maxLength={pollLimits.question + 50}
          hint={senderLabel ? `השם שלך יופיע בתחילת השאלה: ${senderLabel}:` : `עד ${pollLimits.question} תווים.`}
          error={checked ? result.problems.question : undefined}
          onChange={(e) => change({ ...draft, question: e.target.value })} />
        <fieldset className="poll-form__fieldset">
          <legend className="y-field__label">אפשרויות ({draft.options.length} מתוך {pollLimits.maxOptions})</legend>
          <ol className="poll-form__options">
            {draft.options.map((option, index) => (
              <li key={index} className="poll-form__option">
                <Field ref={(el) => { rows.current[index] = el; }} label={`אפשרות ${index + 1}`} dir="auto" value={option}
                  maxLength={pollLimits.option + 20} error={checked ? result.problems.options[index] : undefined}
                  onChange={(e) => setOption(index, e.target.value)} />
                {draft.options.length > pollLimits.minOptions && (
                  <IconButton label={`הסרת אפשרות ${index + 1}`} disabled={busy} onClick={() => {
                    change({ ...draft, options: draft.options.filter((_, i) => i !== index) });
                    requestAnimationFrame(() => rows.current[Math.max(0, index - 1)]?.focus());
                  }}><Trash2 aria-hidden /></IconButton>
                )}
              </li>
            ))}
          </ol>
          {checked && result.problems.list && <p className="poll-form__note" role="alert">{result.problems.list}</p>}
          {draft.options.length < pollLimits.maxOptions && (
            <Button variant="quiet" icon={<Plus aria-hidden />} disabled={busy} onClick={() => {
              change({ ...draft, options: [...draft.options, ''] });
              requestAnimationFrame(() => rows.current[draft.options.length]?.focus());
            }}>הוספת אפשרות</Button>
          )}
        </fieldset>
        <Switch label="אפשר לבחור כמה תשובות" description={draft.multiple ? 'כל אחד יכול לסמן כמה אפשרויות.' : 'כל אחד בוחר אפשרות אחת.'}
          checked={draft.multiple} disabled={busy} onChange={(multiple) => change({ ...draft, multiple })} />
        {unclear && <Banner tone="warning" live="polite" title="לא ברור אם הסקר נשלח">כדאי לבדוק בשיחה לפני ששולחים שוב. שליחה חוזרת של אותו סקר לא תיצור סקר נוסף.</Banner>}
        <p className="poll-form__note">הסקר נשלח מהחשבון המשפחתי ומופיע בשיחה כהודעה של ההורה. מי שבשיחה יוכל להצביע בו.</p>
      </form>
    </Sheet>
  );
}
