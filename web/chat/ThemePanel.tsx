import React, { useRef, type RefObject } from 'react';
import { Bell, KeyRound, LockKeyhole, ShieldCheck } from 'lucide-react';
import { Button, Popover, SegmentedControl, Switch, type SchemePreference } from '../ui';
import { chatListText, profileIcons } from './shared';

export type TextSize = '100' | '115' | '130';

const themes = [
  ['mint', 'מרווה'],
  ['lilac', 'לילך'],
  ['peach', 'אפרסק'],
] as const;
const flairNames: Record<string, string> = { flower: 'פרח', heart: 'לב', sun: 'שמש' };

/** "My space" (docs/DESIGN.md §4): a sheet on phones, a popover dialog next to its button elsewhere. */
export function ThemePanel({
  anchor,
  name,
  theme,
  setTheme,
  scheme,
  setScheme,
  wallpaper,
  setWallpaper,
  flair,
  setFlair,
  effects,
  setEffects,
  textSize,
  setTextSize,
  safetyActive,
  child,
  onOpenSettings,
  onLock,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>;
  name: string;
  theme: string;
  setTheme: (theme: string) => void;
  scheme: SchemePreference;
  setScheme: (scheme: SchemePreference) => void;
  wallpaper: string;
  setWallpaper: (wallpaper: string) => void;
  flair: string;
  setFlair: (flair: string) => void;
  effects: boolean;
  setEffects: (effects: boolean) => void;
  textSize: TextSize;
  setTextSize: (size: TextSize) => void;
  /** Word alerts are on for this child: say so here too (never the words). */
  safetyActive: boolean;
  child: boolean;
  onOpenSettings: () => void;
  onLock: () => void;
  onClose: () => void;
}) {
  const themeGroup = useRef<HTMLDivElement>(null), flairGroup = useRef<HTMLDivElement>(null);
  return (
    <Popover open onClose={onClose} anchor={anchor} label={chatListText.mySpace} className="my-space">
      <div className="my-space__body">
        <header className="my-space__head">
          <span className="chat-list__flair" aria-hidden="true">{React.createElement(profileIcons[flair] || profileIcons.flower)}</span>
          <span>
            <bdi className="my-space__name">{name}</bdi>
            <span className="my-space__sub">{chatListText.mySpace}</span>
          </span>
        </header>

        <Section title="צבע">
          <div ref={themeGroup} role="radiogroup" aria-label="צבע" className="my-space__swatches"
            onKeyDown={(e) => roveRadio(e, themeGroup.current, themes.map(([id]) => id), theme, setTheme)}>
            {themes.map(([id, title]) => (
              <button key={id} type="button" role="radio" data-id={id} aria-checked={theme === id}
                tabIndex={theme === id ? 0 : -1} className="my-space__swatch" onClick={() => setTheme(id)}>
                <span className="my-space__leaf" data-theme={id} aria-hidden="true" />
                <span>{title}</span>
              </button>
            ))}
          </div>
        </Section>

        <Section title="תאורה">
          <SegmentedControl label="תאורה" value={scheme} onChange={(v) => setScheme(v as SchemePreference)}
            options={[{ id: 'light', label: 'בהיר' }, { id: 'dark', label: 'כהה' }, { id: 'system', label: 'לפי המכשיר' }]} />
        </Section>

        <Section title="רקע לשיחה">
          <SegmentedControl label="רקע לשיחה" value={wallpaper} onChange={setWallpaper}
            options={[{ id: 'dots', label: 'נקודות' }, { id: 'petals', label: 'פריחה' }, { id: 'plain', label: 'נקי' }]} />
        </Section>

        <Section title="הסמל שלי">
          <div ref={flairGroup} role="radiogroup" aria-label="הסמל שלי" className="my-space__flairs"
            onKeyDown={(e) => roveRadio(e, flairGroup.current, Object.keys(profileIcons), flair, setFlair)}>
            {Object.entries(profileIcons).map(([id, Icon]) => (
              <button key={id} type="button" role="radio" data-id={id} aria-checked={flair === id}
                aria-label={flairNames[id]} tabIndex={flair === id ? 0 : -1} className="my-space__flair"
                onClick={() => setFlair(id)}>
                <Icon aria-hidden />
              </button>
            ))}
          </div>
        </Section>

        <Section title="גודל טקסט">
          <SegmentedControl label="גודל טקסט" value={textSize} onChange={(v) => setTextSize(v as TextSize)}
            options={[{ id: '100', label: <bdi>100%</bdi> }, { id: '115', label: <bdi>115%</bdi> }, { id: '130', label: <bdi>130%</bdi> }]} />
        </Section>

        <Switch label="קצת קסם בתנועה" checked={effects} onChange={setEffects}
          description="תנועות עדינות בבחירת שיחה ובשליחה. הפחתת תנועה במכשיר תמיד קודמת." />

        {child && (
          <p className="my-space__notice">
            {safetyActive ? <Bell aria-hidden /> : <ShieldCheck aria-hidden />}
            <span>{chatListText.notice}{safetyActive && <> {chatListText.safetyNotice}</>}</span>
          </p>
        )}

        <div className="my-space__actions">
          <Button variant="secondary" icon={<KeyRound />} onClick={onOpenSettings}>החלפת סיסמה</Button>
          <Button variant="secondary" icon={<LockKeyhole />} onClick={onLock}>{chatListText.lock}</Button>
        </div>
      </div>
    </Popover>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="my-space__section">
      <h3 className="my-space__title">{title}</h3>
      {children}
    </section>
  );
}

/** Arrow keys follow the reading direction inside a radiogroup of buttons. */
function roveRadio(e: React.KeyboardEvent, root: HTMLElement | null, ids: string[], value: string, select: (id: string) => void) {
  if (!root) return;
  const rtl = getComputedStyle(root).direction === 'rtl';
  const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1
    : e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
  if (!step) return;
  e.preventDefault();
  const next = ids[(ids.indexOf(value) + step + ids.length) % ids.length];
  select(next);
  root.querySelector<HTMLElement>(`[data-id="${CSS.escape(next)}"]`)?.focus();
}
