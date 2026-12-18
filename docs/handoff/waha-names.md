# Handoff: WAHA private chats, names, mentions, media

Base: `feat/waha-message-actions`. Touched: `src/connectors/waha*.ts`, optional members in `types.ts`, WAHA tests, docs.

## What changed
- Quiet private chats come from `GET /api/default/chats`: one page of 100 a minute, up to 10 pages every 30 minutes, no pictures. Names: address book, push name, chat name, then `+number`. Contacts without a chat are ignored; only new or renamed chats are offered.
- LID↔number pairs: `/lids/{lid}` (≤20 lookups per pass), Sender/SenderAlt, group participants. A known ID is always kept; a message under the other identity goes to the known chat.
- Timeouts: 8 s for control calls and text sends, 180 s for media download, 20 s + 1 s per 64 KiB for media sends (max 10 min). A send timeout is never `SendNotSubmittedError`, never retried.
- `MediaUnavailable('too-large')` comes from the declared `fileLength` (or overflow while reading), `'gone'` only from `media.error` with `code: 5` and `nonRetriable: true`.
- `waha:cursor` is written only when it advances. Receipts are written once per message per pass.

## Mention shape for the web
`Incoming.text` already reads `@Name`. Optional `Incoming.mentions: { start, length, name }[]` gives ranges into that text. Not yet stored by the service. Number-like names are never used.

## Number lookup contract
`lookupDirect(phone)`: 6–15 digits, optional `+`, spaces or dashes, else throws. Throws when not connected or on provider errors. It returns `{ exists: false }` or `{ exists: true, id, title }`, preferring an identity the family already knows. It only calls `GET /api/contacts/check-exists`, sends nothing and adds nothing to the catalog; the route must grant explicitly.

## Evidence (devlikeapro/waha @ 2026.11.1)
- `src/core/engines/gows/session.gows.core.ts`: `getChats`/`toWAChat`, `getContacts`/`toWAContact`, `checkNumberStatus`, `findPNByLid`, `stanzaID`, `NON_RETRIABLE_DOWNLOAD_MEDIA_CODES`.
- `src/core/media/MediaManager.ts` (`media.error`); `src/api/{chats,contacts,lids}.controller.ts`.
- gows-plus is public (devlikeapro/gows-plus v1.0.50, pinned in WAHA's `waha.config.json`). Verified there and in its whatsmeow fork: `mentionedJID`, `isForwarded`, `forwardingScore` JSON tags; outgoing mentions (`PopulateContextInfoWithMentions`); forwarding (`BuildForwardedMessage`). Still unverified: numeric `fileLength`, which identity merged chats keep, and whether CDN expiry maps to NOT_FOUND.

## Tests
Baseline: 555 tests, 546 pass, 9 skipped, 0 fail. After: 564, 555 pass, 9 skipped, 0 fail. Typecheck clean.

## Needs a live check
Real chat/contact JSON, LID chats, mention casing, `media.error` for expired media, upload times.
