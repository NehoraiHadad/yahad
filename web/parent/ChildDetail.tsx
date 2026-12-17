import { ArrowLeft, UserX } from 'lucide-react';
import type { Me } from '../app/types';
import { ChildChats } from '../ChildManagement';
import type { ActionOutcome, ChildAccessChange, ChildGrantChange } from '../childManagementState';
import { ChildTabletSetup } from '../ChildTabletSetup';
import { ChildUsageSettings } from '../ChildUsageSettings';
import type { familyProgress, FamilyOverview } from '../FamilyProgress';
import type { UsageStatus } from '../../src/usage';
import { Banner, Button, EmptyState, IconButton, SkeletonRows, TabPanel, Tabs } from '../ui';
import { ChildAccount } from './ChildAccount';
import { usageText } from './ChildList';
import { chatCount } from './format';
import type { FamilyFeatures } from './Parent';
import type { ChildTab, ParentRoute } from './route';

type Child = ReturnType<typeof familyProgress>['children'][number];
const tabLabels: Record<ChildTab, string> = { chats: 'שיחות', time: 'זמן', account: 'חשבון', tablet: 'טאבלט' };

export function ChildDetail({ me, data, child, route, navigate, busy, stale, createdChild, photoRetryKey, usage, features, wide, openChat,
  onSettings, onRetry, onRefreshCatalog, onAccess, onGrant, onGrantMany, onIdentity, onChanged }: {
  me: Me; data: FamilyOverview | null; child?: Child; route: { view: 'child'; childId: string; tab: ChildTab };
  navigate: (route: ParentRoute, options?: { replace?: boolean }) => void; busy: boolean; stale: boolean; createdChild: string;
  photoRetryKey: string; usage: UsageStatus | null | undefined; features: FamilyFeatures; wide: boolean; openChat: () => void;
  onSettings: (id: string, mode: 'profile' | 'password') => void; onRetry: () => void; onRefreshCatalog: () => void;
  onAccess: (change: ChildAccessChange) => Promise<ActionOutcome>; onGrant: (change: ChildGrantChange) => Promise<ActionOutcome>;
  onGrantMany: (childId: string, groupIds: string[]) => Promise<{ granted: number; error?: unknown }>;
  onIdentity: (childId: string, label: string) => Promise<void>; onChanged: () => void;
}) {
  const back = !wide && <IconButton label="חזרה לבית" onClick={() => navigate({ view: 'home' })}><ArrowLeft className="flip" aria-hidden/></IconButton>;
  if (!data || !child) return <div className="parent-screen">
    <header className="parent-appbar">{back}</header>
    {!data ? (stale ? <EmptyState tone="error" title="לא הצלחנו לטעון את החשבון" text="לא בוצעו שינויים. בדקו את החיבור ונסו שוב."
        action={<Button onClick={onRetry}>ניסיון נוסף</Button>}/> : <SkeletonRows count={4} label="טוענים את החשבון…"/>)
      : <EmptyState icon={<UserX/>} title="החשבון הזה לא נמצא" text="ייתכן שהוא נמחק. אפשר לחזור לרשימת הילדים."
          action={<Button variant="primary" onClick={() => navigate({ view: 'home' })}>לרשימת הילדים</Button>}/>}
  </div>;
  const text = usageText(usage);
  const idPrefix = 'child-' + child.id.replace(/[^\w-]/g, '');
  return <div className="parent-screen child-detail">
    <header className="parent-appbar child-detail__bar">
      {back}
      <div className="child-detail__titles">
        <h1 className={wide ? 't-heading' : 't-title'} tabIndex={-1} data-screen-title dir="auto">{child.name}</h1>
        <p className="t-small t-muted">{chatCount(child.groups.length)}{text ? `, ${text.endsWith('היום') ? text : text + ' היום'}` : ''}{child.paused ? ', הגישה מושהית' : ''}</p>
      </div>
    </header>
    <Tabs label={`ניהול החשבון של ${child.name}`} idPrefix={idPrefix} value={route.tab} className="child-detail__tabs"
      onChange={tab => navigate({ ...route, tab: tab as ChildTab }, { replace: true })}
      items={(Object.keys(tabLabels) as ChildTab[]).map(id => ({ id, label: tabLabels[id] }))}/>
    {createdChild === child.id && <Banner tone="info" live="polite" title={<>החשבון של <bdi>{child.name}</bdi> נוצר</>}>עכשיו בוחרים אילו שיחות יראו בו.</Banner>}
    {stale && <p className="t-small t-muted child-sync-note" role="status">מציגים את המידע האחרון. שינויים יתאפשרו אחרי אימות מול השרת.</p>}
    <TabPanel idPrefix={idPrefix} id={route.tab} className="child-detail__panel">
      {route.tab === 'chats' && <ChildChats data={data} child={child} busy={busy} stale={stale} photoRetryKey={photoRetryKey} features={features}
        onGrant={onGrant} onGrantMany={onGrantMany} onRefresh={onRefreshCatalog} onChanged={onChanged}/>}
      {route.tab === 'time' && <ChildUsageSettings key={child.id} childId={child.id} name={child.name} disabled={busy || stale}/>}
      {route.tab === 'account' && <ChildAccount child={child} busy={busy} stale={stale} features={features} onSettings={onSettings}
        onAccess={onAccess} onIdentity={onIdentity} onDeleted={() => { navigate({ view: 'home' }, { replace: true }); onChanged(); }}/>}
      {route.tab === 'tablet' && <ChildTabletSetup child={child} loaded stale={stale} busy={busy} origin={location.origin}
        siteOrigin={me.siteOrigin} homeNetwork={me.homeNetwork} openChat={openChat} navigate={navigate}
        onPassword={id => onSettings(id, 'password')}/>}
    </TabPanel>
  </div>;
}
