import { useEffect, useState } from 'react';
import { Button, Sheet } from '../ui';
import { readNews, saveNews } from './familyApi';
import { MessageCheckDemo } from './MessageCheckDemo';
import { newest, NEWS } from './news';
import type { ParentRoute } from './route';

/** What is new, once, on the parent's first visit after an update; for a new family, once the
 * setup is done. Closing it in any way counts as seen, on every device of this parent. */
export function NewsSheet({ ready, navigate }: { ready: boolean; navigate: (route: ParentRoute) => void }) {
  const [seen, setSeen] = useState<number | null>(null);
  useEffect(() => { readNews().then(value => setSeen(value.seen), () => { /* Shown another time. */ }); }, []);
  const item = seen === null ? undefined : newest(seen);
  if (!ready || !item) return null;
  const close = () => { const { number } = NEWS.at(-1)!; setSeen(number); void saveNews(number).catch(() => {}); };
  const go = (section: 'check' | 'features') => { close(); navigate({ view: 'settings', section }); };
  return <Sheet open onClose={close} title={item.title} className="alert-sheet news-sheet"
    footer={<div className="news-sheet__actions"><Button block variant="primary" onClick={() => go('check')}>בחירת ילדים והפעלה</Button>
      <Button block variant="quiet" onClick={() => go('features')}>מה עוד אפשר לעשות ביחד</Button></div>}>
    <p>עלבונות, חרם, איומים, מצוקה ופניות של זרים. המחשב שבבית קורא את ההודעות החדשות ומתריע רק לך. הן לא נשלחות לשום מקום.</p>
    <MessageCheckDemo/>
  </Sheet>;
}
