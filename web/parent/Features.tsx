import type { ReactNode } from 'react';
import { BellRing, ChevronRight, Clock, Eye, MessageCircleWarning, MessagesSquare, Share2 } from 'lucide-react';
import { formatRoute, type ChildTab, type ParentRoute } from './route';

/** Everything a parent can turn on or change, in one list, each leading to its place. */
const features: { icon: ReactNode; title: string; text: string; to: ParentRoute | ChildTab }[] = [
  { icon: <MessageCircleWarning aria-hidden/>, title: 'בדיקת הודעות', text: 'התראה על חרם, עלבונות, איומים, מצוקה ופניות של זרים. יש גם הדגמה.', to: { view: 'settings', section: 'check' } },
  { icon: <BellRing aria-hidden/>, title: 'התראות על מילים', text: 'בוחרים מילים, ומקבלים התראה כשאחת מהן מופיעה.', to: 'account' },
  { icon: <Clock aria-hidden/>, title: 'זמן שימוש', text: 'קובעים כמה זמן ביום אפשר להשתמש ביחד.', to: 'time' },
  { icon: <MessagesSquare aria-hidden/>, title: 'שיחות לכל ילד', text: 'רק השיחות שבחרתם מופיעות בטאבלט.', to: 'chats' },
  { icon: <Share2 aria-hidden/>, title: 'מה אחרים רואים', text: 'אישורי קריאה, ״מקלידים״ והצבעה בסקרים.', to: 'account' },
  { icon: <Eye aria-hidden/>, title: 'הודעות שהילדים מראים לך', text: 'מהטאבלט אפשר לסמן הודעה ולהראות אותה רק לך. היא מגיעה להתראות.', to: { view: 'alerts' } },
];
export function Features({ children, navigate }: { children: { id: string }[] | null; navigate: (route: ParentRoute) => void }) {
  return <ul className="parent-card settings-rows">{features.map(({ icon, title, text, to }) => {
    // With several children the parent chooses one on the home screen.
    const target: ParentRoute = typeof to !== 'string' ? to : children?.length === 1 ? { view: 'child', childId: children[0].id, tab: to } : { view: 'home' };
    return <li key={title}><a href={formatRoute(target)} onClick={event => { event.preventDefault(); navigate(target); }}>
      {icon}<span className="settings-rows__text"><strong>{title}</strong><small>{text}</small></span><ChevronRight className="flip" aria-hidden/></a></li>;
  })}</ul>;
}
