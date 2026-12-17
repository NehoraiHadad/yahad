# Yahad UI: conversation

Read `wave2-common.md` and `wave2-api.md` in this folder first (`git show origin/plan/0.8-briefs:docs/handoff/briefs/<file>`). Branch: `feat/ui-conversation`.

## You own

`web/chat/ConversationView.tsx`, `web/chat/Message.tsx`, `web/chat/MessageMenu.tsx`, `web/chat/useConversation.ts`, `web/latestRequest.ts`, `web/eventStream.ts`, `web/HistoryPanel.tsx`, `web/CatalogConversation.tsx`, `web/MessageImage.tsx`, `web/PollMessage.tsx`, `web/SharedContentMessage.tsx`, `web/ChatCelebrationView.tsx`, `web/styles/conversation.css`, `web/poll-message.css`, `web/chatCelebration.css`.

## Build

The Conversation package of `docs/DESIGN.md`, plus the live-update contract.

- Use the SSE `reason` from `docs/handoff/server-core.md`. Only `access`, a missing or an unknown reason hides content and re-verifies. `catalog`, `connection` and `identity` refetch without closing the open chat or losing scroll and draft. `history` with a group refetches history status, so `HistoryPanel` stops polling. Test every reason, above all that revocation empties the open chat.
- Leaf bubbles with own messages at inline-end, day separators, unread divider, jump-to-end pill, quoted-message jump that loads older pages, search in chat with jump to the result.
- Clickable links (http and https only, `rel="noopener noreferrer"`, no preview fetching), mentions from `message.mentions`, media grid, keyboard-accessible viewer and gallery.
- The message menu as a sheet or popover that is always inside the viewport: reactions, reply, copy, edit, delete, and "show my parent" for a child.
- Failed and permanently unavailable media say so honestly.
