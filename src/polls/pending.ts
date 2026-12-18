import type {Store} from '../store.js';
import type {StoredMessage} from '../connectors/types.js';
import type {EncryptedPollVote,ProviderPollVote} from './types.js';
import {hash,open,seal} from '../crypto.js';
import {applyPollVote,validPollVote} from './receive.js';
import {applyProviderVote,validProviderVote} from './provider.js';
const ttl=7*24*60*60_000;
const scope=(f:string,g:string,target:string,slot:string)=>`${f}:${g}:poll-vote:${target}:${slot}`;
export function initializePollVotes(store:Store){
 store.db.exec(`CREATE TABLE IF NOT EXISTS pending_poll_votes (
  family_id TEXT NOT NULL,group_id TEXT NOT NULL,target TEXT NOT NULL,slot TEXT NOT NULL,received INTEGER NOT NULL,body BLOB NOT NULL,
  PRIMARY KEY(family_id,group_id,target,slot),FOREIGN KEY(family_id,group_id) REFERENCES group_keys(family_id,group_id) ON DELETE CASCADE)`);
}
export function clearPollVotes(store:Store,f:string,g:string,target:string){
 store.run('DELETE FROM pending_poll_votes WHERE family_id=? AND group_id=? AND target=?',f,g,target);
}
export function acceptPollVote(store:Store,f:string,g:string,event:EncryptedPollVote):boolean{
 if(!store.retained(f,g)||!validPollVote(event))return false;
 const message=store.getMessage(f,g,event.target);
 if(message?.deleted||message?.restricted){clearPollVotes(store,f,g,event.target);return false;}
 if(message?.kind==='poll'&&message.pollState?.secret){
  const outcome={resolved:false};
  if(applyPollVote(message,event,outcome)){store.putMessage(f,message,false);return true;}
  if(outcome.resolved)return false;
  // A later authenticated alias enrichment may make this decryptable.
  // Stale/invalid retries are bounded and never contribute to the count.
 }
 if(message&&message.kind!=='poll'&&message.kind!=='unsupported')return false;
 pend(store,f,g,event.target,event.id,{target:event.target,id:event.id,time:event.time,voters:[...event.voters],payload:event.payload,iv:event.iv});
 return false;
}
/** Keeps a vote whose poll has not arrived yet, sealed, under the same bounds for
 * both kinds. The first event with an ID is kept; a replay never replaces it. */
function pend(store:Store,f:string,g:string,target:string,eventId:string,safe:object){
 const key=store.groupKey(f,g),slot=hash(key.toString('hex')+':'+eventId);
 store.tx(()=>{
  store.run('DELETE FROM pending_poll_votes WHERE family_id=? AND received<=?',f,Date.now()-ttl);
  store.run('INSERT OR IGNORE INTO pending_poll_votes VALUES(?,?,?,?,?,?)',f,g,target,slot,Date.now(),seal(key,JSON.stringify(safe),scope(f,g,target,slot)));
  store.run(`DELETE FROM pending_poll_votes WHERE rowid IN (SELECT rowid FROM pending_poll_votes
   WHERE family_id=? AND group_id=? ORDER BY received DESC,rowid DESC LIMIT -1 OFFSET 256)`,f,g);
  store.run(`DELETE FROM pending_poll_votes WHERE rowid IN (SELECT rowid FROM pending_poll_votes
   WHERE family_id=? ORDER BY received DESC,rowid DESC LIMIT -1 OFFSET 2048)`,f);
 });
}
/** A provider-decrypted vote (WAHA GOWS): counted at once, or kept until its poll
 * arrives. Returns whether a stored poll changed. */
export function acceptProviderPollVote(store:Store,f:string,g:string,vote:ProviderPollVote):boolean{
 if(!store.retained(f,g)||!validProviderVote(vote))return false;
 const message=store.getMessage(f,g,vote.target);
 if(message?.deleted||message?.restricted){clearPollVotes(store,f,g,vote.target);return false;}
 if(message?.kind==='poll'){
  if(message.pollState?.source!=='provider'||!applyProviderVote(message,vote))return false;
  store.putMessage(f,message,false);return true;
 }
 // A placeholder may still become the poll when the provider supplies it.
 if(message&&message.kind!=='unsupported')return false;
 pend(store,f,g,vote.target,'provider:'+vote.id,{provider:true,target:vote.target,id:vote.id,time:vote.time,voters:[...vote.voters],selected:vote.selected});
 return false;
}
export function drainPollVotes(store:Store,f:string,g:string,message:StoredMessage):boolean{
 const provider=message.pollState?.source==='provider';
 if(!store.retained(f,g)||message.deleted||message.restricted||!provider&&!message.pollState?.secret)return false;
 const key=store.groupKey(f,g);let changed=false;
 for(const row of store.all('SELECT slot,body FROM pending_poll_votes WHERE family_id=? AND group_id=? AND target=? AND received>? ORDER BY received,rowid',f,g,message.id,Date.now()-ttl)){
  const event=JSON.parse(open(key,row.body,scope(f,g,message.id,row.slot)).toString());
  let done=true;
  if(provider){
   // Only a provider-decrypted vote can count here; anything else is discarded.
   if(event?.provider===true){const {provider:_,...vote}=event;changed=applyProviderVote(message,vote as ProviderPollVote)||changed;}
  }else if(event?.provider!==true){
   const outcome={resolved:false};
   changed=applyPollVote(message,event as EncryptedPollVote,outcome)||changed;
   done=outcome.resolved||!validPollVote(event);
  }
  if(done)store.run('DELETE FROM pending_poll_votes WHERE family_id=? AND group_id=? AND target=? AND slot=?',f,g,message.id,row.slot);
 }
 store.run('DELETE FROM pending_poll_votes WHERE family_id=? AND group_id=? AND target=? AND received<=?',f,g,message.id,Date.now()-ttl);
 return changed;
}
