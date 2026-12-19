import React, {useEffect, useId, useState} from 'react';
import {pollDisplay,pollUnavailable,invalidPollText,pollResultDisplay,observedResultsNotice,pollVoteDisplay,
  familyVoteNotice,providerResultsNotice,missedVotesNotice} from '../src/poll-display';
import {Button} from './ui';

type Props = {
  question:string;
  options:unknown;
  results?:unknown;
  /** The family account's vote, when this poll can be voted on here. */
  vote?:unknown;
  /** Sends the account's whole selection ([] withdraws it). Absent: results only. */
  onVote?:(options:number[])=>Promise<boolean>;
};
const votes=(n:number)=>n===1?'קול אחד':`${n} קולות`;
const same=(a:number[],b:number[])=>a.length===b.length&&a.every((x,i)=>x===b[i]);

/** A poll with what is known of its results. Without `vote` it is read only (no controls).
 * With it: one radio group (or check boxes for several answers), the counts, and the
 * family account's current vote, which the whole chat sees as the parent's. */
export function PollMessage({question,options,results,vote,onVote}:Props){
  const display=pollDisplay(question,options);
  if(!display)return <p className="poll-limitation" role="status">{invalidPollText}</p>;
  const count=display.poll.options.length;
  const observed=pollResultDisplay(results,count);
  const mine=pollVoteDisplay(vote,count);
  if(!mine)return <section className="poll-card" aria-label="סקר לקריאה בלבד">
    <p className="poll-question" dir="auto">{display.text}</p>
    <ol className="poll-options" aria-label="אפשרויות הסקר">
      {display.poll.options.map((option,index)=><li key={index}><span dir="auto">{option}</span>{observed && <small className="poll-count" aria-label="הצבעות שהתקבלו ופוענחו">{observed.counts[index]}</small>}</li>)}
    </ol>
    <p className="poll-limitation">{observed?observedResultsNotice:pollUnavailable}</p>
  </section>;
  return <PollVote question={display.text} options={display.poll.options} counts={observed?.counts} missed={!!observed?.missed} vote={mine} onVote={onVote}/>;
}

function PollVote({question,options,counts,missed,vote,onVote}:{question:string;options:string[];counts?:number[];missed:boolean;
  vote:{selectable:number;myChoice:number[]};onVote?:Props['onVote']}){
  const id=useId(),single=vote.selectable===1;
  const [choice,setChoice]=useState(vote.myChoice),[busy,setBusy]=useState(false),[said,setSaid]=useState('');
  // A vote from another device of the account (or another tab) replaces the draft.
  useEffect(()=>{setChoice(vote.myChoice);},[vote.myChoice.join(',')]);
  const total=counts?counts.reduce((a,b)=>a+b,0):0;
  const changed=!same(choice,vote.myChoice),full=!single&&choice.length>=vote.selectable;
  const submit=async(next:number[])=>{
    if(!onVote||busy)return;
    setBusy(true);setSaid('');
    try{if(await onVote(next))setSaid(next.length?'ההצבעה נשלחה.':'ההצבעה בוטלה.');}
    finally{setBusy(false);}
  };
  const toggle=(index:number,on:boolean)=>setChoice(previous=>single?(on?[index]:[]):
    on?[...previous,index].sort((a,b)=>a-b):previous.filter(i=>i!==index));
  const current=vote.myChoice.map(i=>options[i]);
  return <section className="poll-card is-interactive" aria-labelledby={`${id}-q`}>
    <p className="poll-question" id={`${id}-q`} dir="auto">{question}</p>
    <fieldset className="poll-choices" disabled={!onVote||busy} aria-describedby={`${id}-note`}>
      <legend className="poll-hint">{single?'בחירה אחת':vote.selectable<options.length?`אפשר לבחור עד ${vote.selectable} תשובות`:'אפשר לבחור כמה תשובות'}</legend>
      {options.map((option,index)=>{
        const n=counts?.[index]??0,checked=choice.includes(index);
        return <label key={index} className={'poll-choice'+(vote.myChoice.includes(index)?' is-mine':'')}>
          <input type={single?'radio':'checkbox'} name={`${id}-choice`} checked={checked}
            disabled={!checked&&full} onChange={e=>toggle(index,e.target.checked)}/>
          <span className="poll-choice__text" dir="auto">{option}</span>
          {counts&&<span className="poll-choice__count">{votes(n)}</span>}
          {counts&&<span className="poll-choice__bar" aria-hidden="true"><i style={{'--poll':total?n/total:0} as React.CSSProperties}/></span>}
        </label>;
      })}
    </fieldset>
    {onVote&&<div className="poll-actions">
      <Button variant="primary" disabled={!changed||!choice.length} loading={busy}
        onClick={()=>void submit(choice)}>{vote.myChoice.length?'שינוי ההצבעה':'הצבעה'}</Button>
      {vote.myChoice.length>0&&<Button variant="quiet" disabled={busy} onClick={()=>void submit([])}>ביטול ההצבעה</Button>}
    </div>}
    <p className="poll-mine" role="status">
      {current.length?<>ההצבעה שלך: <bdi>{current.join(', ')}</bdi></>:'עוד לא הצבעת בסקר הזה.'}
      {said&&<span className="sr-only"> {said}</span>}
    </p>
    <p className="poll-limitation" id={`${id}-note`}>{familyVoteNotice} {missed?missedVotesNotice:providerResultsNotice}</p>
  </section>;
}
