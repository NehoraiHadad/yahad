/** Display helpers for the parent area (docs/DESIGN.md §3 List row "Times", §6 Copy). */
const lang = () => (typeof document !== 'undefined' && document.documentElement.lang) || 'he';
const dayStart = (time: number) => { const d = new Date(time); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** Today: the time. Yesterday: "אתמול". Within 6 days: the short weekday. Otherwise the short date. */
export function listTime(time: number, now = Date.now()): string {
  const days = Math.round((dayStart(now) - dayStart(time)) / 86400000);
  if (days <= 0) return new Intl.DateTimeFormat(lang(), { hour: '2-digit', minute: '2-digit' }).format(time);
  if (days === 1) return 'אתמול';
  if (days < 7) return new Intl.DateTimeFormat(lang(), { weekday: 'short' }).format(time);
  return new Intl.DateTimeFormat(lang(), { day: 'numeric', month: 'numeric', year: '2-digit' }).format(time);
}
export const fullTime = (time: number) => new Intl.DateTimeFormat(lang(), { dateStyle: 'full', timeStyle: 'short' }).format(time);

export function greeting(now = new Date()): string {
  const hour = now.getHours();
  return hour < 5 ? 'לילה טוב' : hour < 12 ? 'בוקר טוב' : hour < 17 ? 'צהריים טובים' : hour < 22 ? 'ערב טוב' : 'לילה טוב';
}

/** "שיחה אחת" / "3 שיחות" */
export const chatCount = (n: number) => n === 1 ? 'שיחה אחת' : `${n} שיחות`;
export const minutes = (ms: number) => Math.floor(ms / 60000);

export function bytes(n: number): string {
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(1) + ' GB';
  if (n >= 1024 ** 2) return Math.round(n / 1024 ** 2) + ' MB';
  return Math.max(1, Math.round(n / 1024)) + ' KB';
}
