import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, House, KeyRound, SquareTerminal } from 'lucide-react';
import { recognizeKey } from '../../src/ai/key';
import type { AiReason, CliId, ProviderId } from '../../src/ai/types';
import { shownError, type ShownError } from '../api';
import { InlineError } from '../ErrorReference';
import { Banner, Button, Dialog, EmptyState, Field, SegmentedControl } from '../ui';
import { connectAi, disconnectAi, findAi, readAi, signInCodex, testAi, type AiChoice, type AiConnection, type AiFound } from './familyApi';

type Choice = ProviderId | 'ollama';
/** Who receives the messages, who pays, and what that company's terms say. The sources and
 * dates are in docs/AI-PROVIDERS.md; change both together. */
export const aiProviders: Record<Choice, { name: string; to: string; cost: string; terms?: string; link?: string }> = {
  ollama: { name: 'Ollama', to: 'למחשב הזה בלבד. שום הודעה לא יוצאת מהבית.', cost: 'בלי תשלום.' },
  anthropic: { name: 'Anthropic (Claude)', to: 'לחברת Anthropic.', cost: 'התשלום לפי שימוש, בחשבון שלכם אצלם.',
    terms: 'שימוש אוטומטי עם מפתח מותר. ל־Anthropic יש הנחיות נוספות למוצרים שקטינים משתמשים בהם.', link: 'https://www.anthropic.com/legal/aup' },
  openai: { name: 'OpenAI (ChatGPT)', to: 'לחברת OpenAI.', cost: 'התשלום לפי שימוש, בחשבון שלכם אצלם. הוא נפרד ממנוי ChatGPT.',
    terms: 'OpenAI מבקשת לא לשלוח מידע אישי של ילדים מתחת לגיל 13, אלא אם קבעתם איתה שהמידע לא נשמר.', link: 'https://developers.openai.com/api/docs/guides/safety-checks/under-18-api-guidance' },
  openrouter: { name: 'OpenRouter', to: 'לחברת OpenRouter, והיא מעבירה לחברת AI נוספת. יחד מבקש רק חברות שלא אוספות את המידע.', cost: 'התשלום לפי שימוש, בחשבון שלכם אצלם.',
    terms: 'חלים גם התנאים של החברה שאליה ההודעה מועברת.', link: 'https://openrouter.ai/terms' },
  google: { name: 'Google (Gemini)', to: 'לחברת Google. בשימוש חינמי היא עשויה להשתמש בתוכן לשיפור המוצרים שלה.', cost: 'חינם עד מכסה, או תשלום לפי שימוש.',
    terms: 'התנאים של Google לא מתירים להשתמש במפתח כזה באפליקציה שילדים עשויים להשתמש בה. אנחנו ממליצים לבחור אפשרות אחרת.', link: 'https://ai.google.dev/gemini-api/terms' },
  custom: { name: 'כתובת אחרת', to: 'לשרת שבכתובת שהזנתם.', cost: 'לפי מי שמפעיל את השרת.' },
  claude: { name: 'Claude Code', to: 'לחברת Anthropic, דרך התוכנה שבמחשב.', cost: 'נספר במכסה של המנוי שלכם.',
    terms: 'Anthropic מבקשת מאפליקציות להשתמש במפתח ולא במנוי. לא ברור אם בדיקה אוטומטית כזאת מותרת, והיא רשאית להגביל את החשבון. מפתח API הוא הדרך הבטוחה יותר.', link: 'https://code.claude.com/docs/en/legal-and-compliance' },
  codex: { name: 'Codex', to: 'לחברת OpenAI, דרך התוכנה שבמחשב.', cost: 'נספר במכסה של המנוי שלכם.',
    terms: 'OpenAI ממליצה על מפתח לפעולות אוטומטיות, ולא מצאנו היתר ברור לשימוש כזה במנוי. מפתח API הוא הדרך הבטוחה יותר.', link: 'https://developers.openai.com/codex/auth' },
  opencode: { name: 'OpenCode', to: 'לחברה שנכנסתם אליה ב־OpenCode.', cost: 'לפי החשבון שנכנסתם איתו.',
    terms: 'חלים התנאים של החברה שנכנסתם אליה. מנוי אישי לא תמיד מותר לשימוש כזה.', link: 'https://opencode.ai/docs/providers/' },
};

/** Why it did not work, and what to do. */
export const aiReasons: Record<AiReason, string> = {
  off: 'אין חיבור פעיל.',
  not_installed: 'התוכנה כבר לא נמצאת במחשב.',
  outdated: 'הגרסה שבמחשב ישנה. עדכנו את התוכנה ונסו שוב.',
  unsafe: 'לא הצלחנו לוודא שהתוכנה הזאת לא יכולה לגעת בקבצים או להריץ פקודות, ולכן יחד לא משתמש בה. אפשר לחבר מפתח במקום.',
  signed_out: 'התוכנה לא מחוברת לחשבון. צריך להיכנס שוב.',
  bad_key: 'המפתח לא התקבל. בדקו שהעתקתם את כולו ושהוא עדיין פעיל.',
  quota: 'נגמרה המכסה או היתרה בחשבון. החיבור יחזור לעבוד כשהיא תתחדש.',
  offline: 'לא הצלחנו להגיע לשירות. בדקו את האינטרנט ונסו שוב.',
  timeout: 'התשובה לא הגיעה בזמן. נסו שוב.',
  bad_answer: 'הגיעה תשובה שיחד לא יכול להשתמש בה. נסו שוב, או בחרו אפשרות אחרת.',
  no_model: 'לא נמצא מודל שמתאים לבדיקה. התקינו מודל, או כתבו את שמו.',
  limit: 'הגענו למספר הבדיקות להיום. הספירה מתחדשת מחר.',
  busy: 'יש כמה בדיקות בתור. נסו עוד רגע.',
  failed: 'החיבור לא הצליח. נסו שוב.',
};
const nameOf = (connection: AiConnection) => connection.atHome ? aiProviders.ollama.name : aiProviders[connection.provider].name;

export function AiSettings() {
  const [connection, setConnection] = useState<AiConnection | null | undefined>(undefined), [failed, setFailed] = useState(false);
  const [choice, setChoice] = useState<AiChoice | null>(null);
  const load = useCallback(async () => {
    setFailed(false);
    try { setConnection((await readAi()).connection); } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (failed) return <EmptyState tone="error" text="לא הצלחנו לטעון את ההגדרה." action={<Button onClick={() => void load()}>ניסיון נוסף</Button>}/>;
  if (connection === undefined) return <p className="parent-card t-small t-muted" role="status">טוענים…</p>;
  return <>
    <section className="parent-card" aria-labelledby="ai-title">
      <h2 id="ai-title" className="t-title">יש לכם כבר AI? אפשר לבקש ממנו דעה נוספת</h2>
      <p>ההתראות של יחד נבדקות במחשב שבו הוא מותקן, והן העיקר. לא צריך לחבר AI כדי לקבל אותן.</p>
      <p>מי שרוצה יוכל לשאול גם AI משלו אם הודעה חשודה באמת מדאיגה.</p>
      <p className="t-small t-muted">כרגע אפשר לחבר ולבדוק את החיבור. יחד יתחיל להשתמש בו רק בעדכון עתידי של זיהוי ההודעות, ועד אז שום הודעה לא נשלחת.</p>
    </section>
    {connection ? <Connected connection={connection} onChange={load} onGone={() => setConnection(null)}/> : <Options onChoose={setChoice}/>}
    <ConsentDialog choice={choice} onClose={() => setChoice(null)} onConnected={() => { setChoice(null); void load(); }}/>
  </>;
}

function Connected({ connection, onChange, onGone }: { connection: AiConnection; onChange: () => Promise<void>; onGone: () => void }) {
  const [busy, setBusy] = useState<'test' | 'leave' | null>(null), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [error, setError] = useState<ShownError | null>(null);
  const act = async (what: 'test' | 'leave') => {
    if (busy) return;
    setBusy(what); setError(null); setNote(null);
    try {
      if (what === 'leave') { await disconnectAi(); onGone(); return; }
      const result = await testAi();
      setNote(result.ok ? { ok: true, text: 'הבדיקה עברה. החיבור עובד.' } : { ok: false, text: aiReasons[result.reason] });
      await onChange();
    } catch (e) { setError(shownError(e)); } finally { setBusy(null); }
  };
  return <section className="parent-card" aria-labelledby="ai-connected">
    <h2 id="ai-connected" className="t-title">מחובר: <bdi>{nameOf(connection)}</bdi></h2>
    {connection.trouble && !note && <Banner tone="warning" title="החיבור הפסיק לעבוד">{aiReasons[connection.trouble]}</Banner>}
    <p className="t-small t-muted">נשלח {aiProviders[connection.atHome ? 'ollama' : connection.provider].to}</p>
    <p className="t-small t-muted">היום נעשו <bdi>{connection.usedToday}</bdi> בדיקות, מתוך <bdi>{connection.perDay}</bdi> לכל היותר.</p>
    {note && <p className="t-small" role="status">{note.text}</p>}
    <InlineError error={error}/>
    <div className="settings-actions">
      <Button loading={busy === 'test'} disabled={!!busy} onClick={() => void act('test')}>בדיקת החיבור</Button>
      <Button variant="danger" loading={busy === 'leave'} disabled={!!busy} onClick={() => void act('leave')}>ניתוק</Button>
    </div>
  </section>;
}

function Options({ onChoose }: { onChoose: (choice: AiChoice) => void }) {
  const [found, setFound] = useState<AiFound | 'failed' | null>(null);
  const look = useCallback(async () => { try { setFound(await findAi()); } catch { setFound('failed'); } }, []);
  useEffect(() => { void look(); }, [look]);
  const list = found && found !== 'failed' ? found : null;
  return <>
    {list?.ollama && <section className="parent-card" aria-labelledby="ai-home">
      <h2 id="ai-home" className="t-title"><House aria-hidden/> מצאנו <bdi>Ollama</bdi> במחשב הזה</h2>
      <p className="t-small t-muted">האפשרות הפרטית ביותר: ההודעות לא יוצאות מהבית.</p>
      <div className="settings-actions"><Button variant="primary" onClick={() => onChoose({ provider: 'ollama' })}>חיבור</Button></div>
    </section>}
    <KeyForm onChoose={onChoose}/>
    <details className="parent-card ai-advanced">
      <summary>מתקדם: תוכנות AI ומנויים</summary>
      <Banner tone="warning" title="לא ברור שזה מותר">התנאים של החברות לא אומרים בבירור שמותר להשתמש כך במנוי, והן עלולות להגביל את החשבון. עדיף מפתח או שרת בבית.</Banner>
      {!found && <p className="t-small t-muted" role="status">מחפשים…</p>}
      {found === 'failed' && <p className="t-small" role="status">החיפוש לא הצליח.</p>}
      {list && !list.programs.length && <p className="t-small t-muted">לא מצאנו <bdi>Claude Code</bdi>, <bdi>Codex</bdi> או <bdi>OpenCode</bdi>. תוכנה שהותקנה רק למשתמש אחר במחשב לא נראית מכאן.</p>}
      {list?.programs.map(program => <Program key={program.id} program={program} onChoose={onChoose} onRefresh={look}/>)}
      {found && <div className="settings-actions"><Button variant="quiet" onClick={() => { setFound(null); void look(); }}>חיפוש נוסף</Button></div>}
    </details>
  </>;
}

function Program({ program, onChoose, onRefresh }: { program: AiFound['programs'][number]; onChoose: (choice: AiChoice) => void; onRefresh: () => Promise<void> }) {
  const { id, state, command } = program, name = aiProviders[id as CliId].name;
  const [code, setCode] = useState<{ url: string; code: string } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<ShownError | null>(null);
  // While the parent is on the company's page, look for the finished sign-in.
  useEffect(() => {
    if (!code) return;
    let live = true, timer: ReturnType<typeof setTimeout>;
    const until = Date.now() + 15 * 60_000;
    const next = () => { timer = setTimeout(async () => { await onRefresh(); if (!live) return; if (Date.now() < until) next(); else setCode(null); }, 6000); };
    next();
    return () => { live = false; clearTimeout(timer); };
  }, [code, onRefresh]);
  const signIn = async () => {
    setBusy(true); setError(null);
    try {
      const result = await signInCodex();
      if (result.ok) setCode(result); else setError({ text: aiReasons[result.reason] });
    } catch (e) { setError(shownError(e)); } finally { setBusy(false); }
  };
  return <div className="ai-program">
    <h3 className="t-body"><SquareTerminal aria-hidden/> <strong><bdi>{name}</bdi></strong></h3>
    {state === 'ready' && <><p className="t-small t-muted">מותקן ומחובר לחשבון.</p>
      <div className="settings-actions"><Button onClick={() => onChoose({ provider: id })}>חיבור</Button></div></>}
    {state === 'signed_out' && !code && <>
      <p className="t-small t-muted">מותקן, אבל עוד לא נכנסתם לחשבון עבור יחד. צריך לעשות את זה פעם אחת.</p>
      {id === 'codex' ? <div className="settings-actions"><Button loading={busy} onClick={() => void signIn()}>כניסה לחשבון</Button></div>
        : <><p className="t-small">מי שהתקין את יחד צריך להריץ במחשב הזה את הפקודה, להיכנס בדף שנפתח ולחזור לכאן:</p>
          <code className="ai-command" dir="ltr" tabIndex={0}>{command}</code></>}
    </>}
    {state === 'signed_out' && code && <div role="status" className="ai-form">
      <p>פתחו את הדף של <bdi>OpenAI</bdi>, היכנסו לחשבון והקלידו שם את הקוד:</p>
      <p className="ai-code"><bdi dir="ltr">{code.code}</bdi></p>
      <div className="settings-actions"><a className="y-btn y-btn--primary" href={code.url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden/>פתיחת הדף</a></div>
      <p className="t-small t-muted">אחרי הכניסה הדף הזה יתעדכן לבד. הקוד תקף לרבע שעה. אל תתנו אותו לאף אחד.</p>
    </div>}
    {state !== 'ready' && state !== 'signed_out' && <p className="t-small">{aiReasons[state]}</p>}
    <InlineError error={error}/>
  </div>;
}

const companies = [{ id: 'anthropic', label: 'Anthropic' }, { id: 'openai', label: 'OpenAI' }, { id: 'openrouter', label: 'OpenRouter' }, { id: 'google', label: 'Google' }] as const;
function KeyForm({ onChoose }: { onChoose: (choice: AiChoice) => void }) {
  const [key, setKey] = useState(''), [company, setCompany] = useState<typeof companies[number]['id'] | null>(null), [error, setError] = useState<string>();
  const [other, setOther] = useState(false), [url, setUrl] = useState(''), [model, setModel] = useState('');
  const clean = key.trim(), known = recognizeKey(clean);
  const submit = () => {
    if (other) {
      if (!url.trim()) { setError('כתבו את הכתובת.'); return; }
      onChoose({ provider: 'custom', url: url.trim(), key: clean || undefined, model: model.trim() || undefined });
      return;
    }
    if (clean.length < 8) { setError('הדביקו את המפתח.'); return; }
    if (known === 'subscription') { setError('זה קוד כניסה למנוי ולא מפתח. צריך מפתח API.'); return; }
    const provider = known ?? company;
    if (!provider) { setError('בחרו של איזו חברה המפתח.'); return; }
    onChoose({ provider, key: clean });
  };
  return <section className="parent-card" aria-labelledby="ai-key">
    <h2 id="ai-key" className="t-title"><KeyRound aria-hidden/> איך לחבר?</h2>
    <SegmentedControl label="איך לחבר?" value={other ? 'home' : 'key'} options={[{ id: 'key', label: 'מפתח' }, { id: 'home', label: 'שרת בבית' }]}
      onChange={value => { setOther(value === 'home'); setKey(''); setError(undefined); }}/>
    <p className="t-small t-muted">{other ? <>כתובת של <bdi>Ollama</bdi> או של שרת תואם. כשהשרת נמצא בבית, ההודעות לא יוצאות ממנו.</>
      : 'מפתח API הוא קוד שיוצרים בחשבון של חברת ה־AI. הוא נשמר מוצפן במחשב שלכם ולא מוצג שוב.'}</p>
    <form className="ai-form" onSubmit={event => { event.preventDefault(); submit(); }}>
      {other && <Field label="כתובת" dir="ltr" inputMode="url" value={url} placeholder="http://192.168.1.10:11434/v1" autoComplete="off" spellCheck={false}
        error={error} onChange={event => { setUrl(event.target.value); setError(undefined); }}/>}
      <Field label={other ? 'מפתח (אם צריך)' : 'מפתח'} type="password" dir="ltr" autoComplete="off" spellCheck={false} showLabel="הצגת המפתח" hideLabel="הסתרת המפתח"
        value={key} error={other ? undefined : error} hint={!other && known && known !== 'subscription' ? <>זיהינו: <bdi>{aiProviders[known].name}</bdi></> : undefined}
        onChange={event => { setKey(event.target.value); setError(undefined); }}/>
      {other && <Field label="שם המודל (אם צריך)" dir="ltr" value={model} autoComplete="off" spellCheck={false} onChange={event => setModel(event.target.value)}/>}
      {!other && clean.length >= 8 && !known && <SegmentedControl label="של איזו חברה המפתח?" value={company ?? ''} options={companies.map(c => ({ id: c.id, label: c.label }))}
        onChange={value => { setCompany(value as typeof companies[number]['id']); setError(undefined); }}/>}
      <div className="settings-actions">
        <Button type="submit" variant="primary">המשך</Button>
      </div>
    </form>
  </section>;
}

/** Nothing is sent, not even the made-up test, before this is agreed to. */
function ConsentDialog({ choice, onClose, onConnected }: { choice: AiChoice | null; onClose: () => void; onConnected: () => void }) {
  const last = useRef<AiChoice | null>(null);
  if (choice) last.current = choice;
  const [working, setWorking] = useState(false), [error, setError] = useState<ShownError | null>(null);
  useEffect(() => { setError(null); }, [choice]);
  const shown = last.current, about = shown && aiProviders[shown.provider];
  const connect = async () => {
    if (!shown || working) return;
    setWorking(true); setError(null);
    try {
      const result = await connectAi(shown);
      if (result.ok) { last.current = null; onConnected(); } else setError({ text: aiReasons[result.reason] });
    } catch (e) { setError(shownError(e)); } finally { setWorking(false); }
  };
  return <Dialog open={!!choice} onClose={() => { if (!working) onClose(); }} title={`לחבר את ${about?.name ?? ''}?`}
    actions={<><Button disabled={working} onClick={onClose}>ביטול</Button>
      <Button variant="primary" loading={working} onClick={() => void connect()}>הבנתי, לחבר</Button></>}>
    {about && <ul>
      <li><strong>מה יישלח:</strong> רק הודעה שיחד חשד בה, ולידה עד 11 הודעות מאותה שיחה, גם של ילדים אחרים.</li>
      <li><strong>לאן:</strong> {about.to}</li>
      <li><strong>מה מוסתר:</strong> שמות מוחלפים באותיות, וקישורים, כתובות מייל ומספרי טלפון מוסרים. שאר הטקסט נשלח כמו שנכתב, ועלולים להישאר בו פרטים אישיים.</li>
      <li><strong>עלות:</strong> {about.cost}</li>
      {about.terms && <li><strong>תנאי השימוש:</strong> {about.terms} {about.link && <a href={about.link} target="_blank" rel="noopener noreferrer">לתנאים באתר החברה</a>}</li>}
      <li>עכשיו תישלח רק שאלה מומצאת, כדי לבדוק שהחיבור עובד. אפשר לנתק בכל רגע.</li>
    </ul>}
    {working && <p className="t-small t-muted" role="status">בודקים את החיבור. זה יכול לקחת עד דקה.</p>}
    <InlineError error={error}/>
  </Dialog>;
}
