import type { PollOptions } from './connectors/types.js';

// Product display bounds, not a claim about every WhatsApp poll variant.
export const pollDisplayLimits={question:2048,option:512,options:32} as const;
/** WAHA's own bounds for a new poll (MessagePoll in chatting.dto.ts at 2026.11.1): a
 * trimmed question of 1-255 characters and 2-12 unique trimmed options of 1-100. */
export const pollLimits={question:255,option:100,minOptions:2,maxOptions:12} as const;
export const pollUnavailable='הצבעה ותוצאות אינן זמינות כאן.';
export const invalidPollText='לא ניתן להציג את פרטי הסקר: השאלה או האפשרויות חסרות או חורגות מהמגבלות.';

/** Shared allowlist for persistence, public projection and bounded rendering.
 * Copy only plain option text; never keys, answers, context or vote counts. */
export function pollDisplay(question: unknown,options: unknown): {text:string;poll:PollOptions} | undefined {
  if(typeof question!=='string' || !question.trim() || question.length>pollDisplayLimits.question ||
    !Array.isArray(options) || options.length<2 || options.length>pollDisplayLimits.options)return;
  const plain:string[]=[];
  for(let i=0;i<options.length;i++){
    const option=options[i];
    if(typeof option!=='string' || !option.trim() || option.length>pollDisplayLimits.option)return;
    plain.push(option);
  }
  return {text:question,poll:{options:plain}};
}

export const observedResultsNotice='הצבעה אינה זמינה כאן. הספירה כוללת רק הצבעות שהתקבלו ופוענחו; ייתכן שחסרות הצבעות.';
export function pollResultDisplay(value:unknown,options:number):{counts:number[];partial:true;missed?:true}|undefined{
  if(!value || typeof value!=='object')return;
  const v=value as {counts?:unknown;partial?:unknown;missed?:unknown};
  if(v.partial!==true || !Array.isArray(v.counts) || v.counts.length!==options)return;
  const counts:number[]=[];
  for(const n of v.counts){if(!Number.isSafeInteger(n)||n<0||n>512)return;counts.push(n);}
  return v.missed===true?{counts,partial:true,missed:true}:{counts,partial:true};
}

/** The family account has one vote. Parent and children share it, and the chat sees it as the parent's. */
export const familyVoteNotice='ההצבעה היא של החשבון המשפחתי: כולם בשיחה רואים אותה כהצבעה של ההורה, והיא מחליפה הצבעה קודמת של החשבון.';
export const providerResultsNotice='הספירה כוללת הצבעות שהגיעו לכאן בזמן שהחשבון מחובר; הצבעות מזמן ניתוק לא נספרות.';
export const missedVotesNotice='לפחות הצבעה אחת לא נקלטה כאן, ולכן הספירה חסרה. התוצאות המלאות ב־WhatsApp.';
/** The account's vote as the server projected it: an option limit and the chosen indexes. */
export function pollVoteDisplay(value:unknown,options:number):{selectable:number;myChoice:number[]}|undefined{
  if(!value || typeof value!=='object')return;
  const v=value as {selectable?:unknown;myChoice?:unknown};
  if(!Number.isInteger(v.selectable) || (v.selectable as number)<1 || (v.selectable as number)>options || !Array.isArray(v.myChoice) ||
    v.myChoice.length>(v.selectable as number))return;
  const myChoice:number[]=[];
  for(const i of v.myChoice){if(!Number.isInteger(i)||i<0||i>=options||myChoice.includes(i))return;myChoice.push(i);}
  return {selectable:v.selectable as number,myChoice:myChoice.sort((a,b)=>a-b)};
}
