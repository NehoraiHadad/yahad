# Yahad UI: chat list and child shell

Read `wave2-common.md` and `wave2-api.md` in this folder first (`git show origin/plan/0.8-briefs:docs/handoff/briefs/<file>`). Branch: `feat/ui-chat-list`.

## You own

`web/chat/Chat.tsx`, `web/chat/ChatSidebar.tsx`, `web/chat/ThemePanel.tsx`, `web/chat/shared.ts`, `web/app/App.tsx`, `web/GroupAvatar.tsx`, `web/ParentChatFilter.tsx`, `web/AccountSettings.tsx`, `web/styles/chat-list.css`, `web/groupAvatar.css`, `web/account-settings.css`.

## Build

The Chat list / shell package of `docs/DESIGN.md`.

- List pane and two-pane layout at every breakpoint, search, time pill slot, the notice that only chosen chats appear here (and that word alerts are on when `me.safetyActive`), and "My space" with theme, wallpaper, effects and a light/dark/system choice (remove the boolean dark toggle).
- Rows: leaf avatar for a group and circle for a person, sender name and preview type, unread badge, time today and weekday or date before that. Show drafts through an optional prop `drafts?: Record<string, string>` keyed by chat id.
- Unread total in the page title. Lists over 200 rows are virtualised without a new dependency.
- Loading, empty, offline and error states.
- Keep the visible-area, locking and account-switch protections in `Chat.tsx`.
