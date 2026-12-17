import React from 'react';
import type { FamilyOverview } from './FamilyProgress';
import { childLabel } from './childLabels';
import { SegmentedControl, useUid } from './ui';

export type ChatFilter = { mode: 'all' | 'child'; childId: string };
/** This narrows the parent's own groups. It never changes identity or permissions. */
export function filterParentGroups<T extends { id: string }>(groups: T[], filter: ChatFilter, overview: FamilyOverview | null, verified: boolean): T[] {
  if (filter.mode === 'all') return groups;
  if (!verified || !overview?.children.some(child => child.id === filter.childId)) return [];
  const granted = new Set(overview.grants.filter(grant => grant.user_id === filter.childId).map(grant => grant.group_id));
  return groups.filter(group => granted.has(group.id));
}

export function searchChatGroups<T extends { title: string }>(groups: T[], query: string): T[] {
  const normalized = query.normalize('NFKC').trim().toLocaleLowerCase();
  return normalized ? groups.filter(group => group.title.normalize('NFKC').toLocaleLowerCase().includes(normalized)) : groups;
}

export function parentEmptyMessage(filter: ChatFilter, overview: FamilyOverview | null, verified: boolean): string {
  if (filter.mode === 'all') return 'עדיין אין שיחות ברשימה. בדקו את החיבור ורעננו את השיחות בניהול ההורה.';
  if (!verified) return 'מאמתים הרשאות לפני הצגת שיחות.';
  if (!overview?.children.length) return 'עדיין אין חשבונות ילדים. אפשר להוסיף ילד או ילדה בניהול ההורה.';
  if (!overview.children.some(child => child.id === filter.childId)) return 'בחרו ילד או ילדה כדי להציג שיחות מאושרות.';
  return 'אין שיחות מאושרות זמינות לחשבון שנבחר.';
}

export function ParentChatFilter({ filter, overview, verified, onChange }: {
  filter: ChatFilter; overview: FamilyOverview | null; verified: boolean; onChange: (filter: ChatFilter) => void;
}) {
  const id = useUid('chat-filter');
  return <section className="parent-chat-filter" aria-label="סינון שיחות להורה">
    <SegmentedControl label="תצוגת שיחות" value={filter.mode}
      options={[{ id: 'all', label: 'כל השיחות' }, { id: 'child', label: 'לפי ילד' }]}
      onChange={mode => onChange({ ...filter, mode: mode as ChatFilter['mode'] })} />
    {filter.mode === 'all' && <p>הקבוצות והשיחות הפרטיות שסונכרנו בחשבון ההורה. אפשר לקרוא ולשלוח גם בשיחות שלא אושרו לילדים. הרשאות הילדים אינן משתנות.</p>}
    {filter.mode === 'child' && <>
      <div className="parent-chat-filter__field">
        <label htmlFor={id}>בחירת ילד או ילדה</label>
        <select id={id} disabled={!verified || !overview?.children.length}
          value={overview?.children.some(child => child.id === filter.childId) ? filter.childId : ''}
          onChange={event => onChange({ mode: 'child', childId: event.target.value })}>
          <option value="">בחרו חשבון ילד</option>
          {overview?.children.map(child => <option key={child.id} value={child.id}>{childLabel(child)}</option>)}
        </select>
      </div>
      <p>סינון לפי השיחות שאושרו לילד. נשארים בחשבון ההורה; הרשאות השליחה וההיסטוריה עשויות להיות שונות מחשבון הילד.</p>
      {!verified && <p role="status">ממתינים לאימות השיחות המאושרות מול השרת.</p>}
    </>}
  </section>;
}
