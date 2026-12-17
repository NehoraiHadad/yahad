# Yahad server: family API and word alerts

Read `wave2-common.md` and `wave2-api.md` in this folder first (`git show origin/plan/0.8-briefs:docs/handoff/briefs/<file>`). Branch: `feat/family-api`.

## You own

`src/**` and their tests, except that `src/connectors/waha*.ts` changes only if a defect blocks you. Do not edit `web/`.

## Build

1. Every route in `wave2-api.md`, in modules of their own where sensible, not all in `server.ts`. Follow the existing validation, rate-limit, origin and password-confirmation patterns. The mock connector gets a synthetic `lookupDirect`, so the UI can be exercised.
2. Store and publish `mentions`; drop ranges that no longer fit after an edit.
3. Word alerts in `src/safety/` (`types`, `queue`, `worker`, `findings`, `lexicon`, `routes`):
   - A durable local queue filled after a message is stored. It never delays or blocks delivery, has bounded memory and retries, and survives restart.
   - Per child: only messages in chats that child may read, checked again when the finding is written. Incoming and outgoing text, captions and poll text.
   - The detector sits behind a small interface, so a language model can be added later without changing the queue or storage. Build only the parent's word list now. No model, no network call, nothing leaves the home.
   - Matching is Unicode-aware and script-neutral: NFKC, case folding, combining marks removed, whole words, with optional single-letter Hebrew prefixes as one language parameter set. Include a table of true and false matches in the tests.
   - A finding stores ids, time, kind and the matched words, encrypted like other content, never an excerpt. It disappears with its message, chat, child or family.
   - Editing a message re-checks it; deleting it removes its findings. History imports do not raise alerts: only messages newer than the moment alerts were turned on.
   - Off by default. The child can see that alerts are on but never sees words or findings, and child routes cannot reach them.
4. Additive tables only, with `DATABASE_SCHEMA` unchanged, so an older version still opens the database.

## Tests

Authorization for every route (other family, other role, revoked chat), lookup never granting, child deletion leaving siblings and messages intact, no words or content in logs or diagnostics, queue restart and failure, and the cost of ingest before and after with `scripts/bench-server-core.ts`.
