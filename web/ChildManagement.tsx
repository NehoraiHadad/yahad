import React, { useEffect, useRef, useState } from 'react';
import { MessageSquarePlus, Phone, Plus, RefreshCw, User, Users } from 'lucide-react';
import { familyProgress, type FamilyOverview } from './FamilyProgress';
import { ChatAvatar, ChatPicker, chatKind, holders, type PickerGroup } from './GroupPicker';
import type { ActionOutcome } from './childManagementState';
import { ChildActionGuard, confirmedChildGrant, type ChildGrantChange } from './childManagementState';
import { ApiError, shownError, type ShownError } from './api';
import { ErrorReference } from './ErrorReference';
import { AddByPhone } from './parent/AddByPhone';
import type { FamilyFeatures } from './parent/Parent';
import { Button, EmptyState, IconButton, Switch, cx } from './ui';

type Child = ReturnType<typeof familyProgress>['children'][number];
type Props = {
  data: FamilyOverview; child: Child; busy: boolean; stale: boolean; photoRetryKey?: string; features?: FamilyFeatures;
  onGrant: (change: ChildGrantChange) => Promise<ActionOutcome>;
  onGrantMany: (childId: string, groupIds: string[]) => Promise<{ granted: number; error?: unknown }>;
  onRefresh: () => void; onChanged: () => void;
};
type Change = ChildGrantChange & { title: string; phase: 'saving' | 'settled'; acknowledged?: boolean; rejected?: ShownError };

/** The Chats tab: granted chats in Groups and Private, a switch each, then the picker. */
export function ChildChats({ data, child, busy, stale, photoRetryKey, features, onGrant, onGrantMany, onRefresh, onChanged }: Props) {
  const [change, setChange] = useState<Change | null>(null);
  // Chats turned off here stay listed (switch off) until the parent leaves, so a slip can be undone.
  const [kept, setKept] = useState<string[]>([]);
  const [picking, setPicking] = useState(false), [byPhone, setByPhone] = useState(false);
  const guard = useRef(new ChildActionGuard());
  useEffect(() => () => guard.current.invalidate(), []);
  const granted = new Set(data.grants.filter(grant => grant.user_id === child.id).map(grant => grant.group_id));
  const toggle = async (groupId: string, allowed: boolean) => {
    if (busy || stale) return;
    const request = guard.current.begin(); if (request === null) return;
    const update = { childId: child.id, groupId, allowed, title: data.groups.find(group => group.id === groupId)?.title || '' };
    if (!allowed) setKept(current => current.includes(groupId) ? current : [...current, groupId]);
    setChange({ ...update, phase: 'saving' });
    // The parent reconciles with the server either way. A definite server answer is shown
    // as itself; a lost response stays "not confirmed" because it may have been saved.
    const outcome = await onGrant({ childId: update.childId, groupId, allowed });
    const rejected = !outcome.ok && outcome.error instanceof ApiError ? shownError(outcome.error) : undefined;
    if (guard.current.finish(request)) setChange({ ...update, phase: 'settled', acknowledged: outcome.ok, rejected });
  };
  const confirmed = !!change && change.phase === 'settled' && confirmedChildGrant(data, change, stale);
  const saving = change?.phase === 'saving';
  const failed = !!change && change.phase === 'settled' && !stale && !confirmed;
  const rows = data.groups.filter(group => granted.has(group.id) || kept.includes(group.id));
  const sections: { kind: 'group' | 'direct'; title: string; icon: React.ReactNode; rows: PickerGroup[] }[] = [
    { kind: 'group', title: 'קבוצות', icon: <Users aria-hidden/>, rows: rows.filter(group => chatKind(group) === 'group') },
    { kind: 'direct', title: 'שיחות פרטיות', icon: <User aria-hidden/>, rows: rows.filter(group => chatKind(group) === 'direct') },
  ];
  const disabled = busy || stale || saving;
  const canRefresh = data.state === 'connected' && !data.disconnect;
  const feedback = change ? saving ? `שומרים את השינוי ב־${change.title} עבור ${child.name}…`
    : stale ? `לא ניתן לאמת את השינוי בשיחה ${change.title} עבור ${child.name}. ממתינים לחיבור ולרענון לפני שינוי נוסף.`
    : confirmed ? `${change.title} ${change.allowed ? 'אושרה' : 'הוסרה מהשיחות המאושרות'} עבור ${child.name}.`
    : change.rejected ? `השינוי בשיחה ${change.title} עבור ${child.name} לא נשמר. ${change.rejected.text}`
    : `לא התקבל אישור לשינוי בשיחה ${change.title} עבור ${child.name}. מוצג המצב האחרון מהשרת; אפשר לבדוק ולנסות שוב.` : '';
  return <div className="child-chats">
    {/* A failure is shown (and announced) under its own switch; this region speaks the rest. */}
    <div className={cx('child-save-feedback sr-only', confirmed && 'confirmed')} role="status" aria-live="polite">{failed ? '' : feedback}</div>
    {!rows.length
      ? <EmptyState icon={<MessageSquarePlus/>} text={<>עוד לא נבחרו שיחות ל־<bdi>{child.name}</bdi>. רק שיחות שבוחרים כאן יופיעו בטאבלט.</>}/>
      : sections.map(section => (section.rows.length > 0 || section.kind === 'direct') && <section key={section.kind} className="parent-section" aria-labelledby={`grants-${section.kind}`}>
          <h2 id={`grants-${section.kind}`} className="parent-subhead">{section.icon}{section.title}
            <span className="parent-count">{section.rows.filter(group => granted.has(group.id)).length}</span></h2>
          <ul className="parent-card grant-rows">
            {section.rows.map(group => {
              const pending = saving && change?.groupId === group.id;
              const others = holders(group.id, data.grants, data.children, child.id);
              const error = failed && change?.groupId === group.id
                ? <>{change.rejected ? change.rejected.text : 'לא התקבל אישור. מוצג המצב האחרון מהשרת.'}
                    {change.rejected && <ErrorReference code={change.rejected.code} refId={change.rejected.ref}/>}</> : undefined;
              return <li key={group.id} className="grant-row">
                <ChatAvatar group={group} retryKey={photoRetryKey}/>
                <Switch label={<bdi>{group.title}</bdi>} checked={pending ? change!.allowed : granted.has(group.id)}
                  description={granted.has(group.id) || pending ? (others.length ? `גם אצל ${others.join(', ')}` : undefined) : 'כבוי. הילד או הילדה לא רואים את השיחה.'}
                  busy={pending} disabled={disabled} error={error} onChange={value => void toggle(group.id, value)}/>
              </li>;
            })}
            {section.kind === 'direct' && features?.available !== false && <li>
              <button type="button" className="grant-add" disabled={disabled} onClick={() => setByPhone(true)}>
                <span className="y-avatar y-avatar--person y-avatar--sm grant-add__icon" aria-hidden="true"><Phone/></span>
                <span className="grant-add__text"><strong>הוספה לפי מספר טלפון</strong><small>גם למי שעוד לא כתב לחשבון</small></span>
              </button>
            </li>}
          </ul>
        </section>)}
    {!rows.length && features?.available !== false && <Button variant="quiet" icon={<Phone aria-hidden/>} disabled={disabled} onClick={() => setByPhone(true)}>הוספה לפי מספר טלפון</Button>}
    <p className="t-small t-muted child-chats__note">כיבוי שיחה מסתיר אותה מיד מהטאבלט של <bdi>{child.name}</bdi>, ולא משנה את הגישה של אחרים. עותקים שכבר הורדו למכשיר לא נמחקים מרחוק.</p>
    <div className="parent-sticky-foot">
      <Button variant="primary" block icon={<Plus aria-hidden/>} disabled={disabled} onClick={() => setPicking(true)}>בחירת שיחות</Button>
      <IconButton label="רענון רשימת השיחות" disabled={disabled || !canRefresh} onClick={onRefresh}><RefreshCw aria-hidden/></IconButton>
    </div>
    <ChatPicker open={picking} onClose={() => setPicking(false)} groups={data.groups} grants={data.grants} children={data.children}
      childId={child.id} childName={child.name} busy={busy || stale} photoRetryKey={photoRetryKey}
      onConfirm={ids => onGrantMany(child.id, ids)} onRefresh={onRefresh} canRefresh={canRefresh}/>
    <AddByPhone open={byPhone} onClose={() => setByPhone(false)} child={child} disabled={busy || stale}
      onGranted={() => { setByPhone(false); onChanged(); }}/>
  </div>;
}
