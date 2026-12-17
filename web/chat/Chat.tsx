import { useState, useEffect, useMemo, useRef, useSyncExternalStore, type ComponentProps } from 'react';
import { AccountSettings } from '../AccountSettings';
import type { Me } from '../app/types';
import { UsageOverlay } from '../UsageBudget';
import { ChatSidebar } from './ChatSidebar';
import { ConversationView } from './ConversationView';
import { readDrafts, subscribeDrafts } from './drafts';
import { ThemePanel, type TextSize } from './ThemePanel';
import { useConversation } from './useConversation';
import { useScheme } from '../ui/scheme';
import { titleWithUnread, unreadTotal } from './shared';

const stored = (key: string, fallback: string, allowed?: readonly string[]) => {
  try {
    const value = localStorage.getItem(key);
    return value && (!allowed || allowed.includes(value)) ? value : fallback;
  } catch {
    return fallback;
  }
};
const store = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* Storage blocked: this page only. */ }
};

/** The list with this account's unsent drafts. It subscribes here, so typing in the composer
 * renders the list (its rows are memoised) and not the open conversation. */
function SidebarWithDrafts(props: ComponentProps<typeof ChatSidebar>) {
  const userId = props.me.user.id;
  // A string snapshot: equal drafts compare equal, so nothing renders twice.
  const snapshot = () => JSON.stringify(readDrafts(userId));
  const saved = useSyncExternalStore(subscribeDrafts, snapshot, snapshot);
  const drafts = useMemo(() => JSON.parse(saved) as Record<string, string>, [saved]);
  return <ChatSidebar {...props} drafts={drafts} />;
}

export function Chat({
  me,
  onMe,
  logout,
  signOut,
  parent,
  routeGroup,
  onSelect,
  onError,
}: {
  me: Me;
  onMe: (x: Me) => void;
  /** Locks this device; drafts stay. */
  logout: () => Promise<void>;
  /** Leaves the account; its drafts leave this device too. */
  signOut: () => Promise<void>;
  parent: () => void;
  routeGroup?: string | null;
  onSelect?: (group: string | null) => void;
  onError: (error: unknown) => void;
}) {
  const [themeOpen, setThemeOpen] = useState(false),
    [theme, setTheme] = useState(() => stored('yachad-theme', 'mint', ['mint', 'lilac', 'peach'])),
    [effects, setEffects] = useState(() => stored('yachad-effects', 'off') === 'on'),
    [flair, setFlair] = useState(() => stored('yachad-flair', 'flower')),
    [wallpaper, setWallpaper] = useState(() => stored('yachad-wallpaper', 'dots', ['dots', 'plain', 'petals'])),
    [textSize, setTextSize] = useState(() => stored('yachad-text-size', '100', ['100', '115', '130']) as TextSize),
    [settingsOpen, setSettingsOpen] = useState(false);
  // Scheme lives on <html> (web/ui/scheme.ts): light, dark or the device's choice.
  const { preference, setPreference } = useScheme();
  const spaceAnchor = useRef<HTMLButtonElement>(null);
  const conversation = useConversation({ me, onMe, routeGroup, onSelect, onError, overlayOpen: settingsOpen || themeOpen });
  const { budget, usageVerifying, usageSuspended, current, verifyingSelection, composerGroup, groups, groupsVerified, revoked } = conversation;
  useEffect(() => {
    store('yachad-theme', theme);
    store('yachad-wallpaper', wallpaper);
    store('yachad-flair', flair);
    store('yachad-effects', effects ? 'on' : 'off');
    store('yachad-text-size', textSize);
  }, [theme, wallpaper, flair, effects, textSize]);
  // Text size scales the root, so every rem-based size follows. Undone when this account leaves.
  useEffect(() => {
    const root = document.documentElement;
    root.style.fontSize = textSize === '100' ? '' : `${textSize}%`;
    return () => { root.style.fontSize = ''; };
  }, [textSize]);
  // Unread total in the page title; nothing is counted while access is unverified or hidden.
  const unread = groupsVerified && !usageSuspended ? unreadTotal(groups) : 0;
  const baseTitle = useRef(document.title);
  useEffect(() => {
    document.title = titleWithUnread(baseTitle.current, unread);
  }, [unread]);
  useEffect(() => () => { document.title = baseTitle.current; }, []);
  // A chat that was just taken away keeps its place until the message about it is closed.
  const hasChat = !!(current || (verifyingSelection && composerGroup) || revoked);
  return (
    <>
    <UsageOverlay reason={budget.reason || (usageVerifying ? 'checking' : '')} status={budget.status} resume={budget.resume} logout={signOut} theme={theme}/>
    <main data-theme={theme} data-effects={effects ? "on" : "off"} inert={usageSuspended} style={usageSuspended ? { visibility: 'hidden' } : undefined} aria-hidden={usageSuspended || undefined} className={`chat-app ${effects ? 'playful' : ''} ${hasChat ? 'has-chat' : ''}`}>
      <SidebarWithDrafts
        me={me}
        conversation={conversation}
        flair={flair}
        logout={logout}
        parent={parent}
        onOpenTheme={() => setThemeOpen(open => !open)}
        spaceAnchor={spaceAnchor}
      />
      <ConversationView
        me={me}
        conversation={conversation}
        wallpaper={wallpaper}
        effects={effects}
        flair={flair}
        onOpenTheme={() => setThemeOpen(true)}
        onError={onError}
      />
      {themeOpen && (
        <ThemePanel
          anchor={spaceAnchor}
          name={me.user.name}
          theme={theme}
          setTheme={setTheme}
          scheme={preference}
          setScheme={setPreference}
          wallpaper={wallpaper}
          setWallpaper={setWallpaper}
          flair={flair}
          setFlair={setFlair}
          effects={effects}
          setEffects={setEffects}
          textSize={textSize}
          setTextSize={setTextSize}
          safetyActive={!!me.safetyActive}
          child={me.user.role === 'child'}
          onOpenSettings={() => {
            setThemeOpen(false);
            // After the panel has returned focus to its button, so the dialog keeps focus.
            setTimeout(() => setSettingsOpen(true), 0);
          }}
          onLock={() => { setThemeOpen(false); void logout(); }}
          onClose={() => setThemeOpen(false)}
        />
      )}
      {settingsOpen && <AccountSettings onClose={() => setSettingsOpen(false)} />}
    </main>
    </>
  );
}
