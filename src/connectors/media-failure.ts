/** Why a message's media could not be fetched. A permanent failure is never retried;
 * any other error from Incoming.download is treated as transient. */
export class MediaUnavailable extends Error {
  constructor(readonly reason: 'too-large' | 'gone') {
    super('Media ' + reason);
    this.name = 'MediaUnavailable';
  }
}
