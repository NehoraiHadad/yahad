# Conversation and live updates handoff (`feat/ui-conversation`)

On `origin/feat/ui-foundation`. Unmerged.

## What changed

- **Conversation** (`ConversationView`, `Message`, new `chat/conversationLayout.ts`, `RichText`, `MediaViewer`): leaf bubbles (own at inline-end), day chips, unread divider, jump-to-end pill, quote jump through older pages, search in chat with count and highlight. Links are http/https only, `rel="noopener noreferrer"`, no preview. Mentions from `message.mentions`. Media grid, keyboard viewer, gallery.
- **Message menu** (`MessageMenu`): ui `Menu` (sheet on phones, popover otherwise) with reactions, reply, copy, show to parent (child only), edit, delete.
- **Honest states**: failed media says so and offers a retry; unstored media says it may come later or be gone; failed sends offer a retry only when the server says it is safe; uncertain sends never do.
- **HistoryPanel** no longer polls; it reloads on `revision`.
- Poll, celebration and catalog views: tokens, logical sides. No hex or `.dark` rules; panes switch at 599.98px.
- **Fix**: when a child's list fails to load, the usage "checking" curtain now lifts, so the list's error and retry show. Access stays unverified and the earlier list is dropped, so no chat content shows.

## Contracts

- SSE `refresh` goes through `refreshAction` (`latestRequest.ts`). `access`, a missing reason, an unknown reason or bad JSON hide content at once and re-verify. `catalog`, `connection` and `identity` refetch `/groups` and `/me` while keeping the open chat, scroll and draft. `content` refetches only the named chat. `history` with the open group bumps the HistoryPanel revision.
- `POST …/messages/:id/show-parent`: on 404 the action hides and says it is not available yet.
- `web/ui/Menu.tsx` (backwards-compatible): `header` menuitems join arrow navigation; initial focus stays on the list.

## Aliases no longer used

`conversation.css` used `--bg`, `--border`, `--hover`, `--muted`, `--outgoing`, `--receipt-read`; it now uses none.

## For the coordinator

- `ToastProvider` was not mounted on this base, so the conversation uses a small local toast. Switch to `useToast` once `feat/ui-chat-list` is in.
- Phones: when the open chat is revoked, `Chat.tsx` drops `has-chat`, so the list shows instead of the "no longer available" message (wider screens show it).
- When a chat is revoked, its draft is not offered for copying; that needs the composer's drafts store.

## Tests

- Before: 603 tests, 594 passed, 9 skipped, 0 failed.
- Now: 630 tests, 620 passed, 9 skipped, 1 failed: `ui-components` "menu: keyboard navigation…" timed out under full-suite load. It passes alone (twice); the chat-list session saw it at baseline too.
- New: `conversation-view` (10), `conversation-browser` (12, Chromium, stubbed routes), 5 in `chat-catalog-transitions`. Updated: `parent-chat-filter` (refresh mapping, `aria-disabled`).
- Typecheck clean, build passes (JS 465.7 kB, gzip 144.5).
- Screenshots at all four sizes, light/dark, three themes, RTL/LTR.

## Not verified

- Chromium only, mock connector, synthetic data. No real phones, screen readers or pinch zoom.
- Not built: swipe to reply, the "more" reaction picker, a viewer download button (no permission exists), announcing a mention of the child.
- The gallery covers loaded messages only and says so.
- The show-parent route does not exist on the server yet.
