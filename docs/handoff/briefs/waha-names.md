# Yahad WAHA: private chats, names, mentions, media

## Background

Yahad (`NehoraiHadad/yahad`) is a self-hosted family WhatsApp gateway; the provider is WAHA CORE 2026.11.1, engine GOWS, on loopback. A parent links WhatsApp and grants a child specific chats; a child may only ever see granted chats. Private chats can already be granted, but quiet ones never appear in the parent's list and names are poor; the owner wants private chats properly supported. Several sessions work in parallel on separate files toward 0.8; the base is `feat/waha-message-actions`, not `main`. Nothing may be merged or released without the owner's approval.

## Task

FIRST: `git fetch origin feat/waha-message-actions && git checkout -b feat/waha-names-media origin/feat/waha-message-actions` (tip `ca105e7` or later), then `npm ci` with Node 24. Record baseline test results first.

You own `src/connectors/waha*.ts`, `tests/waha.test.ts`, `tests/helpers/waha.ts`, `docs/WAHA.md`, `docs/private-conversations-and-history.md`. Another session owns `src/service.ts`, `src/store.ts`, `src/server.ts`: do not edit those. Additive optional members in `src/connectors/types.ts` are allowed (minimal).

Verify provider behaviour from the official docs (https://waha.devlike.pro/docs/) and the public source at tag `2026.11.1` of `devlikeapro/waha`; don't guess, and mark what you could not verify. Never contact WhatsApp or any real account; use the synthetic provider.

1. Private chats. Use WAHA's chats/contacts endpoints to discover every existing one-to-one chat with the best available name (address-book name, then push name, then phone number) through the existing hooks (`discoverDirect`, title handling). Page through results, bound the work, don't refetch everything every minute, don't download pictures. LID and phone-number identities of the same person must not create duplicate chats, and the id of an already granted chat must never change. Contacts without a chat must not flood the catalogue.
2. Add an optional connector method that lets a parent look up one phone number and get the canonical chat id (WAHA's check-exists endpoint), so a private chat can be granted before any message exists. Connector and tests only; the server route comes later, so document the method's contract. It must send nothing to the other person.
3. One 8s timeout covers every call (`src/connectors/waha-api.ts`). Give media download and media send limits suited to size, distinct from quick control calls. A timed-out SEND must stay "outcome unknown" (see `src/send-outcome.ts`), never reported as failed or retried automatically.
4. Throw `MediaUnavailable` (`src/connectors/media-failure.ts`) for permanent media failures: `too-large` (check the declared `fileLength` before downloading) and `gone` only where the provider response proves it. Everything else stays transient.
5. Incoming mentions show as raw @numbers. Resolve `contextInfo.mentionedJID` (check the exact Go JSON casing in the source) to display names from group participants/contacts, as readable text or a small structured field; fall back to the original text. Never expose a phone number that was not already in the text.
6. Write `waha:cursor` only when it advances. Receipts in very large groups currently cause one store update per receipt (`applyReceipt`): coalesce those for the same message within a tick.

Add tests for each item, including failure paths. Run typecheck and all connector tests.

Commit in logical steps with typed subjects (`feat(waha): …`, `fix(waha): …`) and trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Push `feat/waha-names-media` to origin. Do NOT open a PR, merge, tag, release or trigger workflows. The repository is public: no personal details anywhere.

Done = branch pushed, tests no worse than baseline, and `docs/handoff/waha-names.md` committed on the branch (under 350 words): what changed, the mention data shape for the web, the number-lookup contract, evidence for provider behaviour with source paths, test results, what needs a live check.
