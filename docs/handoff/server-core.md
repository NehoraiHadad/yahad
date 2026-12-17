# Server core handoff (`perf/server-core`)

Based on `feat/waha-message-actions` (`d1895af`); unmerged.

## SSE refresh contract

`event: refresh` carries JSON data with a `reason`:

- `{"reason":"access"}`: grant or revocation, reset, session, password, pause, or membership loss. **Hide and re-verify** (today's `refreshList`).
- `{"reason":"catalog"}`, `{"reason":"connection"}`, `{"reason":"identity"}`: access unchanged. Refetch the list and `/me` without closing the open chat.
- `{"group":"<id>","reason":"content"}`: that chat's messages changed.
- `{"group":"<id>","reason":"history"}`: that chat's history status changed, including a timeout. Refetch `GET /api/groups/:g/history` instead of polling.

A missing, unknown or non-string `reason` means `access`. Grouped events go only to accounts that may read the chat. Other events are unchanged; old clients ignore `reason`. The catalogue event fires only on a real change.

## Additions

- No HTTP route changed shape. A missing `/assets/*` file is now a 404, not `index.html`.
- `/assets/*` is `immutable` for one year and sent as Brotli or gzip by `Accept-Encoding`, with `Vary`. `vite.config.ts` builds the `.br`/`.gz` files; HTML and the API stay `no-store`. Caddy passes encoding through, so the Caddyfile is unchanged.
- Additive table `media_attempts`; `DATABASE_SCHEMA` is unchanged. It holds no content. Permanent failures are never retried. A transient failure gets one immediate retry, then waits doubling from 1 minute to at most 6 hours. "Store full" is retried once space exists.
- `usage.require` only reads. Settlement happens at heartbeat, policy change, sign-out, restart and cleanup.
- Store: `chatList`, `groupIds`, `groupTitles`, `MediaStorageLimit`, statement cache; `syncGroups` returns its change count. `createApp` accepts `staticRoot`.

## Before → after

`scripts/bench-server-core.ts`, synthetic store (20 chats, 20k messages), median of 3 runs:

| request | statements | WAL bytes | p50 ms |
|---|---|---|---|
| child list | 399 → 28 | 16481 → 0 | 7.99 → 2.37 |
| parent list | 203 → 3 | 0 → 0 | 3.94 → 1.37 |
| child messages | 183 → 43 | 24515 → 0 | 6.10 → 2.43 |
| parent messages | 128 → 6 | 0 → 0 | 2.43 → 1.51 |
| catalogue reload, unchanged | 20 rows → 0 | 4123 → 0 | – |

## Tests

- Baseline 555 tests: 546 passed, 9 skipped. Now 571: 562 passed, 9 skipped, 0 failed. Typecheck is clean, and `test:updater` passes (619).
- New test files: `sse-reasons`, `usage-readonly-gate`, `media-attempts`, `chat-list-query`, `history-timer` and `static-assets`. They cover hiding on revocation, unchanged usage totals, media retry and recovery, and no content in logs.
- `parent-chat-filter`: one source-text regex now checks the reason mapping.

## Not verified

- Nothing ran on a Pi, an SD card or a real WAHA.
- The web is unchanged: it still closes the chat on any ungrouped refresh, and `HistoryPanel` still polls.
- Whether real WAHA redeliveries upgrade `unsupported` messages.
- Compression through Caddy and the Windows proxy was not tested end to end.
