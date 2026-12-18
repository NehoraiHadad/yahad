import type {StoredMessage} from '../connectors/types.js';
import {pollDisplayLimits} from '../poll-display.js';
import {aliases,id,newer,pollActorLimit,providerVoters,stamp,validState} from './receive.js';
import type {PollBallot,ProviderPollVote,PublicPollVote} from './types.js';

/** The family account's ballot key. Parent and children share the account's one vote. */
export const selfVoter='self';
export function validProviderVote(vote:ProviderPollVote|undefined):vote is ProviderPollVote{
 return !!vote&&id(vote.target)&&id(vote.id)&&stamp(vote.time)&&vote.time<=Date.now()+300_000&&providerVoters(vote.voters)&&
  (vote.selected===null||Array.isArray(vote.selected)&&vote.selected.length<=pollDisplayLimits.options&&
   vote.selected.every(name=>typeof name==='string'&&name.length>0&&name.length<=pollDisplayLimits.option));
}
const providerState=(m:StoredMessage)=>validState(m)&&m.pollState.source==='provider';

/** Counts one provider-decrypted vote. Each vote is its voter's whole current
 * selection: the newest per voter wins (source time, then event ID), and an empty
 * one stays as a withdrawal so an older replay cannot bring the choice back. A vote
 * that cannot be counted marks the results partial instead of guessing. */
export function applyProviderVote(m:StoredMessage,vote:ProviderPollVote):boolean{
 if(!providerState(m)||!validProviderVote(vote)||vote.target!==m.id)return false;
 const state=m.pollState!,options=m.poll!.options;
 const incomplete=()=>{if(state.partial)return false;state.partial=true;return true;};
 if(vote.selected===null)return incomplete();
 const selected:number[]=[];
 for(const name of vote.selected){
  const index=options.indexOf(name);
  if(index<0||selected.includes(index))return incomplete();
  selected.push(index);
 }
 if(selected.length>state.selectable)return incomplete();
 selected.sort((a,b)=>a-b);
 const self=vote.voters[0]===selfVoter;
 const related=state.ballots.filter(b=>b.aliases.some(a=>vote.voters.includes(a)));
 const merged=self?[selfVoter]:[...new Set([...vote.voters,...related.flatMap(b=>b.aliases)])].sort();
 // Two identities that the provider gave to different people cannot be one voter.
 if(!self&&!aliases(merged))return incomplete();
 // Past the voter limit a new voter is not counted, and the results say so.
 if(!related.length&&state.ballots.length>=pollActorLimit){const changed=!state.limited;state.limited=true;return incomplete()||changed;}
 let winner:PollBallot={aliases:merged,id:vote.id,time:vote.time,selected};
 for(const previous of related)if(!newer(winner,previous))winner={...previous,aliases:merged};
 const next=state.ballots.filter(b=>!related.includes(b));next.push(winner);
 if(JSON.stringify(state.ballots)===JSON.stringify(next))return false;
 state.ballots=next;return true;
}
/** The family account's own vote, for the client. Present only on a poll this
 * provider counts; never carries another voter's identity or selection. */
export function publicPollVote(m:StoredMessage):PublicPollVote|undefined{
 if(!providerState(m))return;
 const mine=m.pollState!.ballots.find(b=>b.aliases[0]===selfVoter);
 return {selectable:m.pollState!.selectable,myChoice:mine?[...mine.selected]:[]};
}
/** The time to count the account's new vote at. It was cast after the account's current
 * vote was seen here, so it is newer even when that vote came from a device whose clock
 * runs ahead (the parent's phone). */
export function ownVoteTime(m:StoredMessage,now=Date.now()):number{
 const mine=m.pollState?.source==='provider'?m.pollState.ballots.find(b=>b.aliases[0]===selfVoter):undefined;
 return mine&&mine.time>=now?mine.time+1:now;
}
/** Whether a vote with these option indexes fits this poll: known, unique, and at
 * most as many as one vote may hold. An empty list withdraws the vote. */
export function validChoice(m:StoredMessage,indexes:readonly number[]):boolean{
 if(!providerState(m))return false;
 return indexes.length<=m.pollState!.selectable&&new Set(indexes).size===indexes.length&&
  indexes.every(i=>Number.isInteger(i)&&i>=0&&i<m.poll!.options.length);
}
