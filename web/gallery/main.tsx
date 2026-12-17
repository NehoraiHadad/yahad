/** DEVELOPMENT ONLY. Every shared component in every state, with scheme, theme and
 * direction switches. Query: ?scheme=dark&theme=lilac&dir=ltr&open=dialog|ack|sheet|menu|popover|toast&corners=1 */
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, Bell, Copy, MessageCircle, MoreVertical, Pencil, Plus, Reply, Send, Trash2, Users } from 'lucide-react';
import '../ui/tokens.css';
import '../ui/fonts/rubik.css';
import '../ui/base.css';
import '../ui/ui.css';
import './gallery.css';
import {
  Avatar, Badge, Banner, Button, Checkbox, Dialog, EmptyState, Field, IconButton, ListRow, Menu, Meter, Popover,
  SearchField, SegmentedControl, Sheet, SkeletonRows, Switch, TabPanel, Tabs, ToastProvider, useToast, type MenuItem,
} from '../ui';

const q = new URLSearchParams(location.search);
const root = document.documentElement;
const set = (k: string, v: string) => { root.setAttribute(k, v); const u = new URL(location.href); u.searchParams.set(k.replace('data-', ''), v); history.replaceState(history.state, '', u); };
if (q.get('scheme')) root.setAttribute('data-scheme', q.get('scheme')!);
if (q.get('theme')) root.setAttribute('data-theme', q.get('theme')!);
if (q.get('dir')) root.setAttribute('dir', q.get('dir')!);
if (q.get('effects')) root.setAttribute('data-effects', q.get('effects')!);

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="g-section" aria-labelledby={`g-${title}`}>
      <h2 className="t-title" id={`g-${title}`}>{title}</h2>
      <div className="g-cards">{children}</div>
    </section>
  );
}
const Card = ({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) => (
  <div className={'g-card' + (wide ? ' g-card--wide' : '')}><span className="g-label">{label}</span><div className="g-stack">{children}</div></div>
);

const menuItems = (log: (s: string) => void): MenuItem[] => [
  { id: 'reply', label: 'תשובה', icon: <Reply className="flip" />, onSelect: () => log('reply') },
  { id: 'delete', label: 'מחיקה', icon: <Trash2 />, danger: true, onSelect: () => log('delete') },
  { id: 'copy', label: 'העתקה', icon: <Copy />, onSelect: () => log('copy') },
  { id: 'edit', label: 'עריכה', icon: <Pencil />, onSelect: () => log('edit') },
  { id: 'show', label: 'להראות להורה', icon: <Bell />, onSelect: () => log('show') },
  { id: 'off', label: 'לא זמין', disabled: true, onSelect: () => log('off') },
];

function Controls() {
  const [scheme, setScheme] = useState(root.getAttribute('data-scheme') ?? 'light');
  const [theme, setTheme] = useState(root.getAttribute('data-theme') ?? 'mint');
  const [dir, setDir] = useState(root.getAttribute('dir') ?? 'rtl');
  const [effects, setEffects] = useState(root.getAttribute('data-effects') ?? 'off');
  return (
    <header className="g-bar">
      <h1 className="t-heading">רכיבים משותפים</h1>
      <SegmentedControl label="ערכת צבע" value={scheme} onChange={(v) => { setScheme(v); set('data-scheme', v); }}
        options={[{ id: 'light', label: 'בהיר' }, { id: 'dark', label: 'כהה' }]} />
      <SegmentedControl label="ערכת נושא" value={theme} onChange={(v) => { setTheme(v); set('data-theme', v); }}
        options={[{ id: 'mint', label: 'מרווה' }, { id: 'lilac', label: 'לילך' }, { id: 'peach', label: 'אפרסק' }]} />
      <SegmentedControl label="כיוון" value={dir} onChange={(v) => { setDir(v); set('dir', v); }}
        options={[{ id: 'rtl', label: 'RTL' }, { id: 'ltr', label: 'LTR' }]} />
      <SegmentedControl label="קצת קסם בתנועה" value={effects} onChange={(v) => { setEffects(v); set('data-effects', v); }}
        options={[{ id: 'off', label: 'רגוע' }, { id: 'on', label: 'קסם ✨' }]} />
    </header>
  );
}

function Overlays() {
  const open = q.get('open');
  const [dialog, setDialog] = useState(open === 'dialog');
  const [ack, setAck] = useState(open === 'ack');
  const [ackChecked, setAckChecked] = useState(false);
  const [sheet, setSheet] = useState(open === 'sheet');
  const [menu, setMenu] = useState(open === 'menu');
  const [pop, setPop] = useState(open === 'popover');
  const [log, setLog] = useState('');
  const menuBtn = useRef<HTMLButtonElement>(null), popBtn = useRef<HTMLButtonElement>(null);
  const toast = useToast();
  useEffect(() => {
    if (open === 'toast') toast.show({ message: 'נוספו 15 דקות להיום', action: { label: 'ביטול', onAction: () => setLog('undo') } });
  }, []);
  return (
    <Section title="שכבות">
      <Card label="דיאלוג, גיליון, תפריט, חלונית">
        <Button onClick={() => setDialog(true)} data-testid="open-dialog">פתיחת דיאלוג</Button>
        <Button variant="danger" onClick={() => setAck(true)} data-testid="open-ack">מחיקת החשבון של תמר</Button>
        <Button onClick={() => setSheet(true)} data-testid="open-sheet">פתיחת גיליון</Button>
        <IconButton ref={menuBtn} label="עוד" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)} data-testid="open-menu"><MoreVertical aria-hidden /></IconButton>
        <Button ref={popBtn} variant="quiet" aria-expanded={pop} onClick={() => setPop(!pop)} data-testid="open-popover">המרחב שלי</Button>
        <Button variant="quiet" onClick={() => toast.show({ message: 'נשלח להורה', action: { label: 'ביטול', onAction: () => setLog('undo') } })} data-testid="open-toast">הצגת הודעה קופצת</Button>
        <output className="g-log" data-testid="log">{log}</output>
      </Card>
      <Dialog open={dialog} onClose={() => { setDialog(false); setLog('dialog-closed'); }} title="לשמור את השינויים?"
        actions={<><Button onClick={() => setDialog(false)}>ביטול</Button><Button variant="primary" onClick={() => { setDialog(false); setLog('saved'); }}>שמירת השינויים</Button></>}>
        <p>השינויים יחולו על הטאבלט של תמר מיד.</p>
      </Dialog>
      <Dialog open={ack} destructive onClose={() => { setAck(false); setAckChecked(false); setLog('ack-closed'); }} title="למחוק את החשבון של תמר?"
        acknowledge={{ label: 'הבנתי שזה סופי', checked: ackChecked, onChange: setAckChecked }}
        actions={<><Button onClick={() => setAck(false)}>ביטול</Button><Button variant="danger-solid" data-requires-ack onClick={() => { setAck(false); setLog('deleted'); }}>מחיקת החשבון</Button></>}>
        <ul><li>תמר לא תוכל להיכנס יותר.</li><li>הטיוטות בטאבלט יימחקו.</li><li>השיחות עצמן נשארות ב־WhatsApp.</li></ul>
      </Dialog>
      <Sheet open={sheet} onClose={() => { setSheet(false); setLog('sheet-closed'); }} title="להראות להורה?"
        footer={<Button variant="primary" size="lg" block onClick={() => { setSheet(false); toast.show({ message: 'נשלח להורה' }); }}>להראות להורה</Button>}>
        <p>ההורה יראה את ההודעה הזו ו־5 ההודעות שלפניה. אף אחד אחר לא יודע.</p>
        <Field label="הערה (לא חובה)" placeholder="מה קרה?" />
      </Sheet>
      <Menu open={menu} onClose={() => setMenu(false)} anchor={menuBtn} label="פעולות להודעה" items={menuItems((s) => setLog(s))} />
      <Popover open={pop} onClose={() => setPop(false)} anchor={popBtn} label="המרחב שלי">
        <div className="g-stack g-pop">
          <strong>המרחב שלי</strong>
          <SegmentedControl label="ערכת צבע" value="system" onChange={() => {}} options={[{ id: 'light', label: 'בהיר' }, { id: 'dark', label: 'כהה' }, { id: 'system', label: 'כמו במכשיר' }]} />
          <Switch label="קצת קסם בתנועה" checked={false} onChange={() => {}} />
          <Button variant="quiet" onClick={() => setPop(false)}>סגירה</Button>
        </div>
      </Popover>
    </Section>
  );
}

/** Four "more" buttons pinned to the viewport corners, for the collision test. */
function Corners() {
  const refs = [useRef<HTMLButtonElement>(null), useRef<HTMLButtonElement>(null), useRef<HTMLButtonElement>(null), useRef<HTMLButtonElement>(null)];
  const [open, setOpen] = useState(-1);
  const names = ['ss', 'se', 'es', 'ee'];
  return (
    <>
      {names.map((n, i) => (
        <React.Fragment key={n}>
          <IconButton ref={refs[i]} className={`g-corner g-corner--${n}`} label={`עוד ${n}`} data-testid={`corner-${n}`} onClick={() => setOpen(open === i ? -1 : i)}><MoreVertical aria-hidden /></IconButton>
          <Menu open={open === i} onClose={() => setOpen(-1)} anchor={refs[i]} label={`תפריט ${n}`} items={menuItems(() => {})} />
        </React.Fragment>
      ))}
    </>
  );
}

function Gallery() {
  const [tab, setTab] = useState('chats');
  const [seg, setSeg] = useState('groups');
  const [sw, setSw] = useState(true);
  const [search, setSearch] = useState('');
  const [check, setCheck] = useState(true);
  return (
    <main className="g-main">
      <Controls />
      <Section title="טיפוגרפיה">
        <Card label="סולם" wide>
          <span className="t-display">טוב שבאת.</span>
          <span className="t-heading">השיחות שלי</span>
          <span className="t-title">כותרת מקטע</span>
          <span className="t-message">טקסט של הודעה, 17 פיקסלים. Hello 123</span>
          <span className="t-body">טקסט רגיל, 16 פיקסלים.</span>
          <span className="t-small t-muted">טקסט משני, 14 פיקסלים.</span>
          <span className="t-caption t-muted num">16:42 · 13px</span>
        </Card>
      </Section>
      <Section title="כפתורים">
        <Card label="סוגים">
          <Button variant="primary">בחירת שיחות</Button>
          <Button>הוספה לפי מספר טלפון</Button>
          <Button variant="quiet">הכול</Button>
          <Button variant="danger">מחיקת החשבון</Button>
          <Button variant="danger-solid">מחיקה סופית</Button>
        </Card>
        <Card label="מצבים">
          <Button variant="primary" disabled>כבוי (aria-disabled)</Button>
          <Button variant="primary" loading>שומרים</Button>
          <Button loading>שומרים</Button>
          <Button variant="primary" size="lg" block>כניסה</Button>
          <Button icon={<Plus />}>הוספת ילד</Button>
          <Button icon={<ArrowLeft className="flip" />} variant="quiet">חזרה</Button>
          <Button className="g-force-focus">מצב מיקוד</Button>
        </Card>
        <Card label="כפתורי סמל">
          <div className="g-row">
            <IconButton label="חזרה"><ArrowLeft className="flip" aria-hidden /></IconButton>
            <IconButton label="עוד"><MoreVertical aria-hidden /></IconButton>
            <IconButton label="מושתק" pressed><Bell aria-hidden /></IconButton>
            <IconButton label="כבוי" disabled><Pencil aria-hidden /></IconButton>
            <IconButton label="שליחה" variant="filled"><Send className="flip" aria-hidden /></IconButton>
          </div>
        </Card>
      </Section>
      <Section title="שדות">
        <Card label="שדה">
          <Field label="שם" hint="כך יופיע השם בטאבלט." defaultValue="תמר" />
          <Field label="סיסמה" type="password" defaultValue="סוד123" error="השם או הסיסמה לא תואמים. אפשר לנסות שוב." />
          <Field label="טלפון" type="tel" defaultValue="+972 50-000-0000" hint="המספר יישמר כ־+972500000000" />
          <Field label="כבוי" disabled defaultValue="לא ניתן לשנות" />
        </Card>
        <Card label="חיפוש ותיבת סימון">
          <SearchField label="חיפוש שיחות" placeholder="חיפוש" value={search} onChange={setSearch} />
          <SearchField label="חיפוש שיחות (מלא)" value="כיתה" onChange={() => {}} />
          <Checkbox label="הבנתי שזה סופי" checked={check} onChange={(e) => setCheck(e.target.checked)} />
          <Checkbox label="כיתה ה׳ 2" description="32 משתתפים" defaultChecked={false} />
        </Card>
        <Card label="מתג">
          <Switch label="אישורי קריאה" description="אחרים יראו מתי תמר קראה את ההודעות." checked={sw} onChange={setSw} />
          <Switch label="מקלדת מקלידה" description="אחרים יראו כשתמר מקלידה." checked={false} onChange={() => {}} error="השינוי לא נשמר. אפשר לנסות שוב." />
          <Switch label="שומרים…" checked busy onChange={() => {}} />
          <Switch label="כבוי" checked={false} disabled onChange={() => {}} />
        </Card>
      </Section>
      <Section title="ניווט">
        <Card label="לשוניות" wide>
          <Tabs label="פרטי הילד" idPrefix="g-tabs" value={tab} onChange={setTab} items={[
            { id: 'chats', label: 'שיחות', badge: <Badge label="5 שיחות">5</Badge> },
            { id: 'time', label: 'זמן' }, { id: 'account', label: 'חשבון' }, { id: 'tablet', label: 'טאבלט' },
          ]} />
          <TabPanel idPrefix="g-tabs" id={tab}><p className="t-small t-muted">התוכן של הלשונית „{tab}”.</p></TabPanel>
        </Card>
        <Card label="בקר מקטעים">
          <SegmentedControl label="סוג שיחה" value={seg} onChange={setSeg} options={[{ id: 'groups', label: 'קבוצות' }, { id: 'private', label: 'שיחות פרטיות' }]} />
        </Card>
      </Section>
      <Section title="משוב">
        <Card label="באנרים" wide>
          <Banner tone="info" title="בודקים את הזמן…">זה ייקח רגע.</Banner>
          <Banner tone="warning" title="לא ברור אם נשלחה" action={<Button variant="quiet">לבדוק שוב</Button>}>ההודעה לא תישלח שוב בלי אישור.</Banner>
          <Banner tone="error" title="אין חיבור ל־WhatsApp" action={<Button variant="quiet">חיבור מחדש</Button>}>ההודעות יחכו עד שהחיבור יחזור.</Banner>
          <Banner tone="alert" title="התראת מילים פעילה">ההורה מקבל התראה כשמופיעות מילים מסוימות.</Banner>
        </Card>
        <Card label="הודעה קופצת (תצוגה סטטית)">
          <div className="y-toast g-static-toast"><span className="y-toast__msg">נוספו 15 דקות להיום</span><button type="button" className="y-toast__action">ביטול</button></div>
        </Card>
        <Card label="ריק ושגיאה">
          <EmptyState icon={<MessageCircle />} text="עוד אין שיחות. ההורה בוחר אותן מהטלפון שלו." />
          <EmptyState tone="error" icon={<MessageCircle />} title="השיחות לא נטענו" text="השרת לא ענה." action={<Button>ניסיון נוסף</Button>} />
        </Card>
        <Card label="טעינה">
          <SkeletonRows count={3} group />
        </Card>
      </Section>
      <Section title="רשימות">
        <Card label="שורות" wide>
          <ListRow avatar={<Avatar name="כיתה ה׳ 2" kind="group" id="g1" />} title="כיתה ה׳ 2" meta="16:42" unread
            secondary={<><span className="g-sender">נועה: </span>מישהי יודעת אם צריך כובע?</>} badge={<Badge label="3 הודעות שלא נקראו">3</Badge>}
            aria-label="כיתה ה׳ 2, 3 הודעות שלא נקראו, היום 16:42" />
          <ListRow selected avatar={<Avatar name="סבתא רותי" kind="person" id="p1" />} title="סבתא רותי" meta="אתמול"
            secondary={<><span className="g-draft">טיוטה: </span>נתראה בשבת</>} />
          <ListRow avatar={<Avatar name="חוג כדורגל עם שם ארוך מאוד שלא נכנס בשורה" kind="group" id="g7" />} title="חוג כדורגל עם שם ארוך מאוד שלא נכנס בשורה אחת" meta="12.11.26"
            secondary="האימון ביום שלישי מתחיל ב־17:00 ולא ב־16:30 כמו בשבוע שעבר" />
          <ListRow avatar={<Avatar name="אבא" kind="person" id="p4" />} title="אבא" secondary="פרטי" trailing={<Switch label="גישה" checked onChange={() => {}} className="g-inline-switch" />} />
        </Card>
        <Card label="אווטרים">
          <div className="g-row">
            {['g1', 'g2', 'g3', 'g4'].map((id, i) => <Avatar key={id} name={['כיתה', 'חוג', 'משפחה', 'Team'][i]} kind="group" id={['a', 'b', 'c', 'd'][i]} />)}
          </div>
          <div className="g-row">
            {['a', 'b', 'c', 'd'].map((id, i) => <Avatar key={id} name={['נועה', 'סבא', 'Dana', 'אמא'][i]} kind="person" id={id} />)}
          </div>
          <div className="g-row">
            <Avatar name="קבוצה" kind="group" size="sm" /><Avatar name="קבוצה" kind="group" size="lg" /><Avatar name="איש" kind="person" size="sm" /><Avatar name="איש" kind="person" size="lg" />
            <Users aria-hidden className="t-muted" />
          </div>
        </Card>
        <Card label="תגים ומדים">
          <div className="g-row"><Badge>3</Badge><Badge>120</Badge><Badge tone="alert">התראה</Badge><Badge tone="warning">כמעט</Badge><Badge tone="neutral">חדש</Badge></div>
          <span className="t-small">היום: 32 מתוך 90 דק׳</span>
          <Meter value={32} max={90} label="זמן היום" valueText="32 מתוך 90 דקות" />
          <span className="t-small">היום: 80 מתוך 90 דק׳</span>
          <Meter value={80} max={90} label="זמן היום" valueText="80 מתוך 90 דקות" />
        </Card>
      </Section>
      <ToastHost />
      {q.get('corners') && <Corners />}
    </main>
  );
}
const ToastHost = () => <Overlays />;

createRoot(document.getElementById('root')!).render(<ToastProvider><Gallery /></ToastProvider>);
