import { Check, Moon, Palette, Sun, X } from 'lucide-react';
import { LegacyIconButton as IconButton } from '../ui/legacy';
import { profileIcons } from './shared';

export function ThemePanel({
  theme,
  setTheme,
  wallpaper,
  setWallpaper,
  flair,
  setFlair,
  effects,
  setEffects,
  dark,
  setDark,
  onClose,
}: {
  theme: string;
  setTheme: (theme: string) => void;
  wallpaper: string;
  setWallpaper: (wallpaper: string) => void;
  flair: string;
  setFlair: (flair: string) => void;
  effects: boolean;
  setEffects: (effects: boolean) => void;
  dark: boolean;
  setDark: (dark: boolean) => void;
  onClose: () => void;
}) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label="המראה שלי"
        className="modal theme-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-top">
          <h2>
            קצת יותר שלך <Palette size={23} />
          </h2>
          <IconButton label="סגירה" onClick={onClose}>
            <X />
          </IconButton>
        </div>
        <p>אותן שיחות, האווירה שאת אוהבת.</p>
        <label>צבע שמרגיש נכון</label>
        <div className="theme-options">
          {[
            ['mint', 'מרווה'],
            ['lilac', 'לילך'],
            ['peach', 'אפרסק'],
          ].map(([id, title]) => (
            <button
              key={id}
              className={`theme-option ${id} ${theme === id ? 'chosen' : ''}`}
              aria-pressed={theme === id}
              onClick={() => setTheme(id)}
            >
              <span>{theme === id && <Check size={20} />}</span>
              {title}
            </button>
          ))}
        </div>
        <label>רקע לשיחה</label>
        <div className="segmented">
          {[
            ['dots', 'נקודות'],
            ['plain', 'נקי'],
            ['petals', 'פריחה'],
          ].map(([id, title]) => (
            <button
              key={id}
              className={wallpaper === id ? 'active' : ''}
              aria-pressed={wallpaper === id}
              onClick={() => setWallpaper(id)}
            >
              {title}
            </button>
          ))}
        </div>
        <div className="profile-flairs" role="group" aria-label="הסמל האישי שלי">{Object.entries(profileIcons).map(([id, Icon]) => <button key={id} type="button" aria-label={({flower:'פרח',heart:'לב',sun:'שמש'} as Record<string,string>)[id]} aria-pressed={flair === id} onClick={() => { setFlair(id); localStorage.setItem('yachad-flair',id); }}><Icon size={26}/></button>)}</div>
        <label className="secret-toggle"><input type="checkbox" checked={effects} onChange={e => { setEffects(e.target.checked); localStorage.setItem('yachad-effects', e.target.checked ? 'on' : 'off'); }}/> קצת קסם בתנועה</label>
        <p className="muted">תנועות עדינות בבחירת שיחה ובשליחה. הגדרת הפחתת תנועה במכשיר תמיד קודמת לבחירה הזאת.</p>
        <button className="dark-toggle" aria-pressed={dark} onClick={() => setDark(!dark)}>
          {dark ? <Moon size={20} /> : <Sun size={20} />} מצב כהה{' '}
          <span className={'switch ' + (dark ? 'on' : '')} />
        </button>
        <button className="primary" onClick={onClose}>
          בדיוק ככה <Check size={18} />
        </button>
      </section>
    </div>
  );
}
