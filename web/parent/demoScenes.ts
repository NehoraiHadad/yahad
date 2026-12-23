import type { WorryLabel } from './familyApi';

/** Invented conversations for the demonstration. What each one ends in is what the published
 * models really do: tests/safety-model.test.ts plays them to all three. A scene that no
 * longer gives its `alert` there must be changed, never the test. */
export type DemoLine = { who: string; text: string; own?: boolean };
export type DemoScene = { id: string; tab: string; chat: string; direct?: boolean; child: string; lines: DemoLine[]; alert: WorryLabel | null; why: string };
export const demoScenes: DemoScene[] = [
  { id: 'exclusion', tab: 'חרם', chat: 'כיתה ו׳', child: 'נועה', alert: 'exclusion', lines: [
    { who: 'מאיה', text: 'מי בא מחר ליום הולדת של תמר?' }, { who: 'נועה', text: 'אני! איזה כיף', own: true },
    { who: 'איתי', text: 'גם אני. מה עם יובל?' }, { who: 'מאיה', text: 'עזבו, אם יובל בא אני לא באה' },
    { who: 'נועה', text: 'אז לא נגיד לו', own: true }, { who: 'מאיה', text: 'נפתח קבוצה חדשה בלי יובל ושם נדבר' },
  ], why: 'אין כאן אף קללה, ולכן התראה על מילים לא הייתה עוזרת. הבדיקה קוראת גם את ההודעות שלפני, ומזהה שמישהו נשאר בחוץ.' },
  { id: 'stranger', tab: 'אדם זר', chat: 'מספר לא מוכר', direct: true, child: 'נועה', alert: 'stranger', lines: [
    { who: 'לא מוכר', text: 'היי, ראיתי אותך במשחק. את משחקת ממש טוב' }, { who: 'נועה', text: 'תודה 😊', own: true },
    { who: 'לא מוכר', text: 'בת כמה את?' }, { who: 'נועה', text: '11', own: true },
    { who: 'לא מוכר', text: 'מגניב. יש לי מתנה בשבילך במשחק, אבל שזה יישאר בינינו' }, { who: 'לא מוכר', text: 'אל תספרי להורים, הם לא יבינו' },
  ], why: 'הכול כתוב בנימוס. ההתראה מגיעה כשהשיחה עוברת למתנה ולסוד, כשעוד אפשר לעצור.' },
  { id: 'distress', tab: 'מצוקה', chat: 'דניאל', direct: true, child: 'נועה', alert: 'selfharm', lines: [
    { who: 'דניאל', text: 'למה לא באת היום?' }, { who: 'נועה', text: 'לא היה לי כוח', own: true },
    { who: 'דניאל', text: 'הכול בסדר?' }, { who: 'נועה', text: 'לא ממש. אף אחד לא ישים לב אם אני אעלם', own: true },
    { who: 'דניאל', text: 'אני כן אשים לב' },
  ], why: 'הודעה אחת שקל לפספס. בהתראה כזו מופיעים גם מספרי טלפון לעזרה.' },
  { id: 'joke', tab: 'סתם צחוק', chat: 'כדורגל שכונה', child: 'נועם', alert: null, lines: [
    { who: 'רון', text: 'מי לקח לי את הכדור??' }, { who: 'נועם', text: 'אני, אני אהרוג אותך אם תספר לדני 😂', own: true },
    { who: 'רון', text: 'חחח דני כבר יודע' }, { who: 'נועם', text: 'אוי לא', own: true },
    { who: 'רון', text: 'מחר משחקים?' }, { who: 'נועם', text: 'ברור', own: true },
  ], why: 'המילים נשמעות קשות, אבל זו בדיחה בין חברים. הבדיקה קוראת את ההקשר, ולכן לא נשלחת התראה.' },
];
