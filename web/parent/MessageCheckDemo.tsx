import { useEffect, useRef, useState } from 'react';
import { CircleCheck, House, MessageCircleWarning, Pause, Play, RotateCcw } from 'lucide-react';
import { Button, SegmentedControl, cx, useMediaQuery } from '../ui';
import { demoScenes } from './demoScenes';
import { alertTitle } from './Alerts';

const STEP_MS = 1700;

/** The message check as a short film: an invented chat arrives, the home computer reads it,
 * and the parent does or does not get an alert. It moves only after "play", can be paused,
 * and with reduced motion goes straight to its end. Nothing here reads or sends anything. */
export function MessageCheckDemo() {
  const [id, setId] = useState(demoScenes[0].id), [step, setStep] = useState(0), [playing, setPlaying] = useState(false);
  const still = useMediaQuery('(prefers-reduced-motion: reduce)');
  const scene = demoScenes.find(item => item.id === id)!, last = scene.lines.length + 1, done = step === last;
  useEffect(() => {
    if (!playing) return;
    if (done) { setPlaying(false); return; }
    const timer = setTimeout(() => setStep(value => still ? last : value + 1), step && !still ? STEP_MS : 0);
    return () => clearTimeout(timer);
  }, [playing, step, still, last, done]);
  // The result may be below the edge of a sheet or a small screen.
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (done) end.current?.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' }); }, [done]);
  const play = () => { if (done) setStep(0); setPlaying(true); };
  return <div className="check-demo">
    <SegmentedControl label="שיחה לדוגמה" value={id} onChange={value => { setId(value); setStep(0); setPlaying(true); }}
      options={demoScenes.map(item => ({ id: item.id, label: item.tab }))}/>
    <div className="check-demo__chat">
      <p className="check-demo__title"><strong>{scene.chat}</strong><small>הטאבלט של {scene.child}</small></p>
      <ol aria-label="השיחה לדוגמה">{scene.lines.map((line, index) =>
        <li key={index} className={cx(line.own && 'is-own', index >= step && 'is-waiting')} aria-hidden={index >= step || undefined}>
          {!line.own && !scene.direct && <strong>{line.who}</strong>}<span>{line.text}</span></li>)}</ol>
      {!step && !playing && <div className="check-demo__play"><Button variant="secondary" icon={<Play aria-hidden/>} onClick={play}>הפעלת ההדגמה</Button></div>}
    </div>
    <p className="check-demo__home t-small"><House aria-hidden/>{!step ? 'המחשב שבבית מחכה להודעות' : done ? 'המחשב שבבית קרא את כל השיחה'
      : <>המחשב שבבית קורא: הודעה <bdi>{step}</bdi> מתוך <bdi>{scene.lines.length}</bdi></>}</p>
    <div ref={end} role="status" className={cx('check-demo__end', scene.alert ? 'is-alert' : 'is-calm', !done && 'is-waiting')}>
      {/* Kept in place while hidden, so that nothing below jumps when it appears. */}
      <div aria-hidden={!done || undefined}>
        <p className="check-demo__phone">{scene.alert ? <MessageCircleWarning aria-hidden/> : <CircleCheck aria-hidden/>}
          <span><small>אצלך, ב״התראות״ של יחד</small><strong>{scene.alert ? alertTitle({ kind: 'model', label: scene.alert }, scene.child) : 'אין התראה'}</strong></span></p>
        <p className="t-small">{scene.why}</p>
      </div>
    </div>
    {(!!step || playing) && <Button icon={playing ? <Pause aria-hidden/> : done ? <RotateCcw aria-hidden/> : <Play aria-hidden/>}
      onClick={() => playing ? setPlaying(false) : play()}>{playing ? 'עצירה' : done ? 'הפעלה שוב' : 'המשך'}</Button>}
    <p className="t-small t-muted">השיחות והשמות מומצאים, אבל התוצאות אמיתיות: כך הגיבו המודלים של יחד לשיחות האלה. בשיחות אחרות הבדיקה עלולה לפספס או לטעות.</p>
  </div>;
}
