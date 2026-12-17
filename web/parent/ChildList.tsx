import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Plus, Users } from 'lucide-react';
import { api } from '../api';
import type { familyProgress } from '../FamilyProgress';
import type { UsageStatus } from '../../src/usage';
import { Avatar, Button, EmptyState, Meter, SkeletonRows, cx } from '../ui';
import { chatCount, minutes } from './format';
import { formatRoute, type ParentRoute } from './route';

type Child = ReturnType<typeof familyProgress>['children'][number];
export type UsageMap = Record<string, UsageStatus | null | undefined>;

/** Today's use per child, read every minute. A child whose read fails shows no minutes. */
export function useChildUsage(ids: string[]): UsageMap {
  const [usage, setUsage] = useState<UsageMap>({});
  const key = ids.join('|'), generation = useRef(0);
  useEffect(() => {
    if (!ids.length) return;
    const request = ++generation.current;
    const read = () => Promise.all(ids.map(id => api<UsageStatus>('/parent/usage/' + encodeURIComponent(id)).then(value => [id, value] as const, () => [id, null] as const)))
      .then(entries => { if (request === generation.current) setUsage(Object.fromEntries(entries)); });
    void read();
    const timer = setInterval(() => void read(), 60000);
    return () => { clearInterval(timer); generation.current++; };
  }, [key]);
  return usage;
}

/** "48 מתוך 90 דק׳" or "48 דק׳ היום" without a limit. */
export function usageText(status: UsageStatus | null | undefined): string | null {
  if (!status) return null;
  const used = minutes(status.usedMs);
  if (status.minutes === null) return `${used} דק׳ היום`;
  return `${used} מתוך ${status.minutes + minutes(status.bonusMs)} דק׳`;
}

export function childStatus(child: Child, stale: boolean): string {
  return stale ? 'ממתינים לאימות מול השרת' : child.paused ? 'הגישה מושהית' : !child.groups.length ? 'עוד לא נבחרו שיחות' : '';
}

/** The children card: each row opens the child's detail. */
export function ChildList({ children, usage, selected, loading, stale, busy, heading, navigate, onAdd, onRetry }: {
  children: Child[]; usage: UsageMap; selected: string; loading: boolean; stale: boolean; busy: boolean; heading?: boolean;
  navigate: (route: ParentRoute) => void; onAdd: () => void; onRetry: () => void;
}) {
  return <section className="parent-section" aria-labelledby="children-title">
    <header className="parent-section__head">
      {heading ? <h1 id="children-title" className="t-heading">הילדים</h1> : <h2 id="children-title" className="t-title">הילדים</h2>}
      {!!children.length && <Button variant="quiet" icon={<Plus aria-hidden/>} disabled={busy || stale || loading} onClick={onAdd}>הוספה</Button>}
    </header>
    {loading ? (stale
      ? <EmptyState tone="error" title="לא הצלחנו לטעון את הילדים" text="לא בוצעו שינויים. בדקו את החיבור ונסו שוב." action={<Button onClick={onRetry}>ניסיון נוסף</Button>}/>
      : <div className="parent-card"><SkeletonRows count={2} label="טוענים את הילדים…"/></div>)
      : !children.length
        ? <div className="parent-card"><EmptyState icon={<Users/>} text="עוד אין חשבונות ילדים. מוסיפים חשבון, ואז בוחרים לו שיחות. אף שיחה לא נפתחת לבד."
            action={<Button variant="primary" icon={<Plus aria-hidden/>} disabled={busy || stale} onClick={onAdd}>הוספת ילד או ילדה</Button>}/></div>
        : <ul className="parent-card child-rows">{children.map(child => {
            const status = usage[child.id], text = usageText(status), note = childStatus(child, stale);
            const limit = status && status.minutes !== null ? status.minutes + minutes(status.bonusMs) : null;
            const route: ParentRoute = { view: 'child', childId: child.id, tab: 'chats' };
            return <li key={child.id}>
              <a className={cx('child-row', selected === child.id && 'is-selected')} href={formatRoute(route)} aria-current={selected === child.id ? 'page' : undefined}
                onClick={event => { event.preventDefault(); navigate(route); }}>
                <Avatar name={child.name} kind="person" id={child.id}/>
                <span className="child-row__text">
                  <strong dir="auto">{child.name}</strong>
                  <span className="child-row__facts">
                    <span>{chatCount(child.groups.length)}</span>
                    {text && <span>{text}</span>}
                  </span>
                  {note && <span className={cx('child-row__note', child.paused && 'is-warning')}>{note}</span>}
                </span>
                <ChevronRight className="flip child-row__chev" aria-hidden/>
                {limit !== null && status && <Meter className="child-row__meter" value={minutes(status.usedMs)} max={Math.max(1, limit)}
                  label={`הזמן של ${child.name} היום`} valueText={text ?? undefined}/>}
              </a>
            </li>;
          })}</ul>}
  </section>;
}
