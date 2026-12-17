# Conversation and live updates handoff (`feat/ui-conversation`)

Based on `origin/feat/ui-foundation`. Unmerged.

## What changed

- **Conversation** (`ConversationView`, `Message`, new `chat/conversationLayout.ts`, `RichText`, `MediaViewer`): app bar, leaf bubbles (own at inline-end), day chips, unread divider (opens there), jump-to-end pill with new count, typing dots, quote jump that loads older pages, search in chat with count, up/down and highlight. Links are http/https only, `rel="noopener noreferrer"`, no preview. Mentions come from `message.mentions`. Media grid, keyboard viewer, gallery sheet (media/files/links).
- **Message menu** (`MessageMenu`): ui `Menu` (sheet on phones, clamped popover otherwise) with reactions, reply, copy, show to parent (child only), edit, delete. Long-press, right-click, ⋯, Shift+F10.
- **Honest states**: failed media says so and offers a retry; media not stored says it may come later or be gone; failed sends offer a retry only when the server says it is safe; uncertain sends never do.
- **HistoryPanel** no longer polls; it reloads on `revision`.
- `PollMessage`, `poll-message.css`, `chatCelebration.css`, `CatalogConversation`: tokens and logical sides. No hex, `.dark` rules or 650px rules left; panes switch at 599.98px.
- **Fix** (from the chat-list session): when a child's list fails to load, the usage "checking" curtain now lifts, so the list's error and retry show. Access stays unverified and the earlier list is dropped, so no chat content shows.

## Contracts

- SSE `refresh` goes through `refreshAction` (`latestRequest.ts`). `access`, a missing reason, an unknown reason or bad JSON hide content at once and re-verify. `catalog`, `connection` and `identity` refetch `/groups` and `/me` while keeping the open chat, scroll and draft. `content` refetches only the named chat. `history` with the open group bumps the HistoryPanel revision.
- `POST …/messages/:id/show-parent`: on 404 the action hides and says it is not available yet.
- `web/ui/Menu.tsx` (backwards-compatible): `header` menuitems join arrow navigation; initial focus stays on the list.

## Aliases no longer used

`conversation.css` used `--bg`, `--border`, `--hover`, `--muted`, `--outgoing`, `--receipt-read`; it now uses none. Poll and celebration CSS never used any.

## For the coordinator

- `ToastProvider` was not mounted on this base, so the conversation uses a small local toast. Switch to `useToast` once `feat/ui-chat-list` is in.
- Phones: when the open chat is revoked, `Chat.tsx` drops `has-chat`, so the list shows instead of the "no longer available" message (wider screens show it).
- When a chat is revoked, its draft is not offered for copying; that needs the composer's drafts store.
- `me.safetyActive` is not read here.

## Tests

- Before: 603 tests, 594 passed, 9 skipped, 0 failed.
- Now: 630 tests, 620 passed, 9 skipped, 1 failed: `ui-components` "menu: keyboard navigation…" timed out under full-suite load. It passes on its own (twice); the chat-list session saw the same timeout at its baseline.
- New: `conversation-view` (10), `conversation-browser` (12, Chromium, stubbed routes), 5 in `chat-catalog-transitions`. Updated: `parent-chat-filter` (refresh mapping, `aria-disabled`).
- Typecheck clean, build passes (JS 465.7 kB, gzip 144.5).
- Screenshots: 390×844, 820×1180, 1180×820, 1280×800; light/dark; mint, lilac, peach; RTL and LTR.

## Not verified

- Chromium only, mock connector, synthetic data. No real phones, screen readers or pinch zoom.
- Not built: swipe to reply, the "more" reaction picker, a viewer download button (no permission exists), announcing a mention of the child.
- The gallery covers loaded messages only and says so.
- The show-parent route does not exist on the server yet.
