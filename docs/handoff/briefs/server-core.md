# Yahad server core: refresh bug, SD writes, speed

## Background

Yahad (`NehoraiHadad/yahad`) is a self-hosted family WhatsApp gateway: Fastify + encrypted SQLite, React web, WAHA provider, on a Raspberry Pi 4 with an SD card. A parent grants a child specific chats; a child may only ever see granted chats, and hiding content immediately on revocation/reset is a deliberate privacy rule that must stay. Several sessions work in parallel on separate files toward version 0.8; the base is `feat/waha-message-actions`, not `main`. Nothing may be merged or released without the owner's approval.

## Task

FIRST: `git fetch origin feat/waha-message-actions && git checkout -b perf/server-core origin/feat/waha-message-actions` (tip `ca105e7` or later), then `npm ci` with Node 24. Record baseline test results before changing anything.

You own `src/service.ts`, `src/store.ts`, `src/server.ts`, `src/usage.ts`, `src/chat-read-state.ts`, `src/history.ts`, their tests, and the Caddyfile/build config for item 5. Do NOT edit `src/connectors/*` or `web/*` (others own them). `src/connectors/media-failure.ts` (`MediaUnavailable`) is a fixed contract: the connector throws it for permanent failures; any other download error is transient.

Root-cause fixes only, no raised limits or masking:
1. WAHA reloads its catalogue every 60s; `reconcileGroups` (`src/service.ts` ~332) rewrites every title and emits an ungrouped SSE event, which makes the client tear down the open chat (`web/main.tsx` ~502-525, 621-672). Write and notify only on real change. Give SSE events an explicit reason so a client can tell "catalogue/title changed" from "access may have changed" (revoked, reset, session). Unknown or missing reason must still mean hide. Keep old clients safe.
2. `usage.require` settles usage in a transaction several times per request (`src/server.ts` ~168-178, `src/usage.ts` ~127), so GETs write to the WAL (measured 12.4KB and 3 commits per GET). Make the authorization check a read-only calculation; settle only on heartbeat or policy change, with exact accounting, including restart, quota exhaustion mid-request and clock jumps.
3. Failed media is re-downloaded, rewritten and notified on every connector tick (`repairMissingMedia`, `src/service.ts` ~495). Persist an outcome: permanent (`MediaUnavailable`, over the size limit, store full) or transient with a next-attempt time and bounded backoff. No write or notify when nothing changed. "Store full" must be retryable once space exists. Also let a message stored earlier as kind `unsupported` be upgraded when the provider now supplies real media or text for it.
4. `GET /api/groups` costs 209-391 statements and messages 185 (20 chats, 20k messages). Use one joined query for the list and authorize once per request; keep unread counters correct; make `update()` skip write and notify when nothing changed (`groupReceipts` is private and changes often: persist it without notifying when the visible status did not change).
5. Hashed `/assets/*` get immutable caching and compressed delivery; API and HTML stay `no-store`.
6. The child's history panel polls every 3s (`web/HistoryPanel.tsx:14`): expose the state change through grouped SSE so the web can stop polling (web side is done later), and expire timeouts by one timer instead of only on read.

Schema: prefer additive tables without bumping `DATABASE_SCHEMA`; read `docs/SCHEMA-UPGRADES.md` and `src/chat-read-state.ts` for the precedent, because the updater can only roll back when the schema is unchanged.

Add tests for each behaviour, particularly: revocation still hides at once; usage totals identical before/after; media retry and recovery; content never in logs. Measure before/after (statements, WAL bytes, p50) with a synthetic store. Never connect to WhatsApp.

Commit in logical steps with typed subjects (`fix(server): …`, `perf(store): …`) and trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Push `perf/server-core` to origin. Do NOT open a PR, merge, tag, release or trigger workflows. The repository is public: no personal details anywhere.

Done = branch pushed, tests no worse than baseline, and a file `docs/handoff/server-core.md` committed on the branch (under 450 words): the SSE reason contract exactly as the web should consume it, API additions, before/after numbers, test results, what is unverified.
