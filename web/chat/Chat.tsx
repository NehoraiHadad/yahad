import { useState, useEffect } from 'react';
import { AccountSettings } from '../AccountSettings';
import type { Me } from '../app/types';
import { UsageOverlay } from '../UsageBudget';
import { ChatSidebar } from './ChatSidebar';
import { ConversationView } from './ConversationView';
import { ThemePanel } from './ThemePanel';
import { useConversation } from './useConversation';

export function Chat({
  me,
  onMe,
  logout,
  parent,
  routeGroup,
  onSelect,
  onError,
}: {
  me: Me;
  onMe: (x: Me) => void;
  logout: () => Promise<void>;
  parent: () => void;
  routeGroup?: string | null;
  onSelect?: (group: string | null) => void;
  onError: (error: unknown) => void;
}) {
  const [themeOpen, setThemeOpen] = useState(false),
    [theme, setTheme] = useState(() => localStorage.getItem('yachad-theme') || 'mint'),
    [effects, setEffects] = useState(() => localStorage.getItem('yachad-effects') === 'on'),
    [flair, setFlair] = useState(() => localStorage.getItem('yachad-flair') || 'flower'),
    [dark, setDark] = useState(() => localStorage.getItem('yachad-dark') === 'true'),
    [wallpaper, setWallpaper] = useState(() => localStorage.getItem('yachad-wallpaper') || 'dots'),
    [settingsOpen, setSettingsOpen] = useState(false);
  const conversation = useConversation({ me, onMe, routeGroup, onSelect, onError, overlayOpen: settingsOpen || themeOpen });
  const { budget, usageVerifying, usageSuspended, current, verifyingSelection, composerGroup } = conversation;
  useEffect(() => {
    localStorage.setItem('yachad-theme', theme);
    localStorage.setItem('yachad-dark', String(dark));
    localStorage.setItem('yachad-wallpaper', wallpaper);
  }, [theme, dark, wallpaper]);
  return (
    <>
    <UsageOverlay reason={budget.reason || (usageVerifying ? 'checking' : '')} status={budget.status} resume={budget.resume} logout={logout}/>
    <main inert={usageSuspended} style={usageSuspended ? { visibility: 'hidden' } : undefined} aria-hidden={usageSuspended || undefined} className={`chat-app theme-${theme} ${effects ? 'playful' : ''} ${dark ? 'dark' : ''} ${current || (verifyingSelection && composerGroup) ? 'has-chat' : ''}`}>
      <ChatSidebar
        me={me}
        conversation={conversation}
        flair={flair}
        logout={logout}
        parent={parent}
        onOpenTheme={() => setThemeOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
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
          theme={theme}
          setTheme={setTheme}
          wallpaper={wallpaper}
          setWallpaper={setWallpaper}
          flair={flair}
          setFlair={setFlair}
          effects={effects}
          setEffects={setEffects}
          dark={dark}
          setDark={setDark}
          onClose={() => setThemeOpen(false)}
        />
      )}
      {settingsOpen && <AccountSettings onClose={() => setSettingsOpen(false)} />}
    </main>
    </>
  );
}
