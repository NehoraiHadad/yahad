import { compareChatActivity } from './chatOrder';
import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { shownError, type ShownError } from './api';
import { InlineError } from './ErrorReference';
import { GroupAvatar } from './GroupAvatar';
import { avatarTint, Button, EmptyState, IconButton, SearchField, SegmentedControl, Sheet, cx, useToast } from './ui';

export type PickerGroup = { id: string; title: string; lastMessageTime?: number; kind?: 'group' | 'direct' };
export type PickerGrant = { user_id: string; group_id: string };
export function filterGroups(groups: PickerGroup[], query: string) {
  const search = query.normalize('NFKC').trim().toLocaleLowerCase();
  return search ? groups.filter(g => g.title.normalize('NFKC').toLocaleLowerCase().includes(search)) : groups;
}
export const chatKind = (group: PickerGroup) => group.kind === 'direct' ? 'direct' : 'group';

/** A group is a leaf and a person is a circle (docs/DESIGN.md Summary). */
export function ChatAvatar({ group, retryKey, size = 'sm' }: { group: PickerGroup; retryKey?: string | number; size?: 'sm' | 'md' }) {
  const kind = chatKind(group) === 'direct' ? 'person' : 'group';
  return <GroupAvatar groupId={group.id} title={group.title} retryKey={retryKey}
    className={`y-avatar y-avatar--${kind} ${size === 'sm' ? 'y-avatar--sm' : ''} y-avatar--t${avatarTint(group.id)}`}/>;
}

/** "כבר אצל תמר" for chats another child already has. */
export function holders(groupId: string, grants: PickerGrant[], children: { id: string; name: string }[], except: string) {
  const ids = new Set(grants.filter(grant => grant.group_id === groupId && grant.user_id !== except).map(grant => grant.user_id));
  return children.filter(child => ids.has(child.id)).map(child => child.name);
}

/** The full-screen chat picker: search, Groups or Private, multi-select, and one confirm button. */
export function ChatPicker({ open, onClose, groups, grants, children, childId, childName, busy, photoRetryKey, onConfirm, onRefresh, canRefresh }: {
  open: boolean; onClose: () => void; groups: PickerGroup[]; grants: PickerGrant[]; children: { id: string; name: string }[];
  childId: string; childName: string; busy: boolean; photoRetryKey?: string | number;
  onConfirm: (groupIds: string[]) => Promise<{ granted: number; error?: unknown }>;
  onRefresh?: () => void; canRefresh?: boolean;
}) {
  const [query, setQuery] = useState(''), [kind, setKind] = useState<'group' | 'direct'>('group');
  const [selected, setSelected] = useState<string[]>([]), [saving, setSaving] = useState(false), [error, setError] = useState<ShownError | null>(null);
  const toast = useToast();
  useEffect(() => { if (open) { setQuery(''); setSelected([]); setError(null); } }, [open, childId]);
  const owned = useMemo(() => new Set(grants.filter(g => g.user_id === childId).map(g => g.group_id)), [grants, childId]);
  const available = groups.filter(group => !owned.has(group.id));
  const counts = { group: available.filter(g => chatKind(g) === 'group').length, direct: available.filter(g => chatKind(g) === 'direct').length };
  const visible = filterGroups(available, query).filter(group => chatKind(group) === kind).slice().sort(compareChatActivity);
  const toggle = (id: string) => setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  const confirm = async () => {
    const ids = selected.filter(id => groups.some(group => group.id === id) && !owned.has(id));
    if (!ids.length || saving) return;
    setSaving(true); setError(null);
    const result = await onConfirm(ids);
    setSaving(false);
    if (result.granted) toast.show({ message: result.granted === 1 ? `נוספה שיחה אחת ל־${childName}.` : `נוספו ${result.granted} שיחות ל־${childName}.` });
    if (result.error === undefined) { onClose(); return; }
    setSelected(ids.slice(result.granted));
    setError(result.error ? shownError(result.error) : { text: 'פעולה אחרת עדיין רצה. נסו שוב בעוד רגע.' });
  };
  const count = selected.length;
  return <Sheet open={open} onClose={() => { if (!saving) onClose(); }} title={<>שיחות ל־<bdi>{childName}</bdi></>} className="chat-picker"
    footer={<>
      <InlineError error={error}/>
      <Button variant="primary" size="lg" block loading={saving} disabled={!count || busy}
        onClick={() => void confirm()}>{count === 0 ? 'בוחרים שיחות להוספה' : count === 1 ? 'הוספת שיחה אחת' : `הוספת ${count} שיחות`}</Button>
    </>}>
    <div className="chat-picker__controls">
      <div className="chat-picker__search">
        <SearchField label="חיפוש שיחה לפי שם" placeholder="חיפוש שיחה" value={query} onChange={setQuery} autoComplete="off" maxLength={200}/>
        {onRefresh && <IconButton label="רענון רשימת השיחות" disabled={!canRefresh || busy} onClick={onRefresh}><RefreshCw aria-hidden/></IconButton>}
      </div>
      <SegmentedControl label="סוג שיחה" value={kind} onChange={value => setKind(value as 'group' | 'direct')}
        options={[{ id: 'group', label: `קבוצות (${counts.group})` }, { id: 'direct', label: `פרטיות (${counts.direct})` }]}/>
    </div>
    <p className="sr-only" role="status" aria-live="polite">{`${visible.length} שיחות מוצגות, ${count} נבחרו`}</p>
    {visible.length
      ? <ul className="picker-rows" aria-label={kind === 'group' ? 'קבוצות' : 'שיחות פרטיות'}>{visible.map(group => {
          const others = holders(group.id, grants, children, childId), checked = selected.includes(group.id);
          return <li key={group.id}>
            <label className={cx('picker-row', checked && 'is-checked')}>
              <input type="checkbox" checked={checked} disabled={saving} onChange={() => toggle(group.id)}
                aria-describedby={others.length ? `picker-others-${group.id}` : undefined}/>
              <ChatAvatar group={group} retryKey={photoRetryKey}/>
              <span className="picker-row__text">
                <strong dir="auto">{group.title}</strong>
                {others.length > 0 && <small id={`picker-others-${group.id}`}>כבר אצל {others.join(', ')}</small>}
              </span>
            </label>
          </li>;
        })}</ul>
      : <EmptyState text={query ? 'אין שיחה בשם הזה. אפשר לנסות שם אחר.'
          : !groups.length ? 'אין שיחות ברשימה. אחרי שהחשבון מחובר אפשר לרענן את רשימת השיחות.'
          : kind === 'group' ? `כל הקבוצות כבר אצל ${childName}.` : `כל השיחות הפרטיות כבר אצל ${childName}.`}
          action={query ? <Button variant="quiet" onClick={() => setQuery('')}>ניקוי החיפוש</Button> : undefined}/>}
  </Sheet>;
}
