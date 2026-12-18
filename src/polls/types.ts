/** Internal only. Persisted in a separate table sealed with the conversation key;
 * never spread into an API response, notification or log.
 * `source:'provider'` marks a poll whose votes the provider already decrypted
 * (WAHA GOWS): there is no secret and no creator identity to pin. */
export interface PollContext {secret?:string;creators:string[];selectable:number;source?:'provider'}
export interface EncryptedPollVote {target:string;id:string;time:number;voters:string[];payload:string;iv:string}
/** A vote the provider decrypted. `voters` are the voter's own provider identities
 * (PN and/or LID, without device), or exactly ['self'] for the family account.
 * `selected` holds option names as the provider reports them, the voter's whole
 * current selection ([] withdraws); null means the provider could not decrypt it. */
export interface ProviderPollVote {target:string;id:string;time:number;voters:string[];selected:string[]|null}
export interface PollBallot {aliases:string[];time:number;id:string;selected:number[]}
/** `partial` records that at least one vote for this poll could not be read. */
export interface PollState extends PollContext {fingerprint:string;ballots:PollBallot[];limited?:boolean;partial?:boolean}
/** `missed`: a vote for this poll is known to have been unreadable. */
export interface ObservedPollResults {counts:number[];partial:true;missed?:true}
/** The family account's own vote on a poll it can vote on. `selectable` is the most
 * options one vote may hold (1 is a single-choice poll). */
export interface PublicPollVote {selectable:number;myChoice:number[]}
