import { compareChatActivity } from './chatOrder';
import { CheckCircle2, Circle } from 'lucide-react';
import type { ParentRoute } from './parent/route';
import { Button } from './ui';
import type { PickerGrant, PickerGroup } from './GroupPicker';
import { childLabel } from './childLabels';

export type FamilyChild = { id: string; name: string; senderLabel?: string; paused?: boolean; accessRevision?: number };
export type FamilyOverview = {
  children: FamilyChild[]; groups: PickerGroup[]; grants: PickerGrant[];
  state: string; connector?: string; wahaUpgrade?: boolean; wahaPreparing?: boolean; linked?: boolean; disconnect?: string | null; disconnectHistory?: string | null;
};
/** Derived only from server-persisted accounts/grants and current connector state.
 * This is setup readiness, never evidence that a child device has signed in. */
export function familyProgress(data: FamilyOverview) {
  const connected = data.state === 'connected' && !data.disconnect;
  const children = data.children.slice().sort((a, b) => a.name.localeCompare(b.name, 'he') || a.id.localeCompare(b.id)).map(child => {
    const granted = new Set(data.grants.filter(grant => grant.user_id === child.id).map(grant => grant.group_id));
    const groups = data.groups.filter(group => granted.has(group.id))
      .slice().sort(compareChatActivity);
    return { ...child, groups, ready: !child.paused && connected && groups.length > 0 };
  });
  const pendingChild = children.find(child => !child.groups.length);
  const next = !connected ? 'connect' : !children.length ? 'child' : pendingChild ? 'groups' : 'login';
  return { connected, children, pendingChild, next,
    completed: Number(connected) + Number(children.length > 0) + Number(children.length > 0 && !pendingChild) };
}

/** First-run checklist on Home while setup is incomplete. The next step is one button. */
export function FamilyProgress({ data, busy, stale, onAdd, navigate }: {
  data: FamilyOverview; busy: boolean; stale: boolean; onAdd: () => void; navigate: (route: ParentRoute) => void;
}) {
  const progress = familyProgress(data);
  const steps = [
    { done: progress.connected, label: 'חיבור WhatsApp' },
    { done: progress.children.length > 0, label: 'חשבון לילד או לילדה' },
    { done: progress.children.length > 0 && !progress.pendingChild, label: 'שיחות לכל חשבון' },
  ];
  const next = progress.next === 'connect' ? { label: 'לחיבור WhatsApp', go: () => navigate({ view: 'settings', section: 'connection' }) }
    : progress.next === 'child' ? { label: 'הוספת ילד או ילדה', go: onAdd }
    : progress.next === 'groups' && progress.pendingChild ? { label: `בחירת שיחות עבור ${childLabel(progress.pendingChild)}`,
        go: () => navigate({ view: 'child', childId: progress.pendingChild!.id, tab: 'chats' }) }
    : null;
  return <section className="parent-card family-progress" aria-labelledby="family-progress-title">
    <h2 id="family-progress-title" className="t-title">ממשיכים מהמקום שבו עצרתם</h2>
    <ol className="setup-checklist" aria-label="התקדמות ההכנה">
      {steps.map(step => <li key={step.label} className={step.done ? 'is-done' : ''}>
        {step.done ? <CheckCircle2 aria-hidden/> : <Circle aria-hidden/>}<span>{step.label}</span>
        <span className="sr-only">{step.done ? 'הושלם' : 'עוד לא'}</span>
      </li>)}
    </ol>
    <p role="status" className="t-small t-muted">{progress.completed} מתוך 3 שלבים{stale ? '. המידע ממתין לרענון' : ''}</p>
    {next && <Button variant="primary" block disabled={busy || stale} onClick={next.go}>{next.label}</Button>}
  </section>;
}
