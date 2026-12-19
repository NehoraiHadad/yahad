# Family API and word alerts (`feat/family-api`)

Based on `feat/ui-foundation` (`de94ab8`); unmerged. Server only: `web/` and `src/connectors/waha*.ts` untouched.

## What changed

- All `wave2-api.md` routes: `src/family-api.ts` (lookup, grant, delete child, storage), `src/safety/routes.ts`, shared checks in `src/route-context.ts`. `/api/me` gains `safetyActive` (children). SSE `event: alerts` (`{}`) goes to parents only.
- Mock `lookupDirect`: a valid number ending in 0 is "not on WhatsApp"; others become `<digits>@s.whatsapp.net`.
- `mentions` are stored and published; every write drops ranges that no longer read `@name` (`src/mentions.ts`).
- Word alerts (`src/safety/`): a stored live message adds its id to a durable SQLite queue in the same transaction (one insert). A background worker checks 32 at a time. Bounds: 20k rows (then new work is skipped), 6 attempts waiting 5 s up to 1 h. Only messages newer than the moment alerts were turned on; history never. Access is rechecked when a finding is written. Matching: NFKC, case fold, marks removed, whole words/phrases, optional one-letter Hebrew prefixes as a language parameter set. Detectors implement `SafetyDetector`.
- Additive tables `safety_settings` (words sealed with the master key), `safety_queue` (ids only), `safety_findings` (matched words sealed with the chat key, no excerpt). All cascade with child, message, chat or family; deleting a message removes its findings. `DATABASE_SCHEMA` stays 6.
- "What others see" (`src/sharing/`): additive table `child_sharing(family_id, child_id, read, typing, polls)`, cascading with the child; a child without a row has all three on. `GET/PUT /api/parent/sharing/:childId` (parent, CSRF, whole object). `/api/me` returns `sharing` for a child. `sharingAllows(store, f, userId, key)` is true for a parent; `/read` and `/typing` answer 403 `SHARING_OFF` when off.

## Contracts for the UI

- Error codes reuse catalogued ones, since the catalogue is in `web/`: rate limits `429 SEND_RATE_LIMIT` (lookups 10/min and 60/h per family; show-parent 30/min per child), provider failure `502 GROUP_SYNC_FAILED`, grant of an unknown number `404 NOT_FOUND`.
- `direct-lookup` returns the stored title when `known`.
- Alert `time`: message time for `word`, time of showing for `shown`.
- Settings changes send `refresh` reason `identity`, so a child refetches `/me`.

## Coordinator

- Wire the UI (add-by-phone, delete child, storage, inbox, settings, show my parent).
- Optionally add dedicated codes with catalogue entries.

## Ingest cost (`scripts/bench-server-core.ts`, 20×1000, median of 3)

| | statements | WAL B | p50 ms |
|---|---|---|---|
| ingest, before | 18 | 10413 | 0.260 |
| ingest, alerts off | 18 | 10413 | 0.216 |
| ingest, alerts on (200 words) | 19 | 10403 | 0.270 |
| background check per message | 13 | – | 0.25–0.37 |

GET routes are unchanged (28/3/43/6 statements).

## Tests

- Baseline 603: 594 passed, 9 skipped. Now 630: 621 passed, 9 skipped, 0 failed. Typecheck and build clean.
- New: `family-api` (other family, other role, origin; lookup never grants; child deletion keeps siblings and messages; storage; mentions), `safety-alerts` (flow, revocation, edit/delete, restart, retry and drop, full queue, cascades, SSE, no words in logs, diagnostics or plaintext database files), `safety-lexicon` (31-row true/false table).

## Not verified

- `test:updater` (no Python or updater files touched).
- Real WAHA lookups, mentions on real edits, a Pi.
- Real word lists: prefixes can over-match short words (ש + a three-letter word).
- Findings for a chat revoked later stay in the inbox: a judgement call.
