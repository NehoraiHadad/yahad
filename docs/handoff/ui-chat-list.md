# Chat list and child shell handoff (`feat/ui-chat-list`)

Based on `origin/feat/ui-foundation`. Unmerged.

## What changed

- **List** (`ChatSidebar`): mark, title, time-pill slot (`UsageIndicator`, or the optional `timePill` prop), `SearchField`, `ListRow` rows, notice, and a footer with "My space" and lock. Parents keep the filter (now a `SegmentedControl`).
- **Rows**: leaf for groups, circle for people, sender and media-type preview, badge, time (today, "אתמול", weekday within 6 days, `dd.mm.yy`; full date in `title` and the row name). Nothing shows before access is verified.
- **Virtualised** over 200 rows, no dependency. Arrow keys, Home and End move between rows. 500 rows at 4× CPU slowdown: about 58 fps (p95 17 ms), or about 53 fps when every photo fails.
- **States**: skeleton, empty, no results, offline (browser offline or stream down 4 s), stale list, load error.
- **Shell**: two panes from 600px (320px list, 360px from 1024px). Unread total in the page title. The usage hiding, `key={me.user.id}` and `overlayOpen` are unchanged.
- **My space**: popover, or a sheet below 600px. Theme, light/dark/system (the boolean toggle and `dark` class are gone), wallpaper, flair, text size, effects, notice, password, lock.
- **App**: `ToastProvider`; splash and boot error use `Spinner` and `EmptyState`. `AccountSettings`: restyled in CSS only, markup unchanged.

## Contracts

- `Chat` and `ChatSidebar` take `drafts?: Record<string, string>` (chat id → text). The open chat shows no draft line.
- `me.safetyActive` is read optionally; add it to `Me` in `web/app/types.ts`.
- `GroupAvatar` gained optional `kind` and `size`; without `kind` it renders as before.
- `shared.ts` exports `chatTime`, `chatPreview`, `unreadTotal`, `titleWithUnread` and `chatListText`.

## For the coordinator

- Wire drafts: `useSyncExternalStore(subscribeDrafts, () => readDrafts(me.user.id))`, passed to `Chat`.
- Move `conversation.css`'s 650px pane rules to 599.98px. Until then its back button also shows at 600–649px.
- Dead now: `.dark` rules in `conversation.css` and `styles/ui.css`, and `.theme-panel button`.
- My files use no aliases and no `LegacyIconButton`.
- `styles/base.css` keeps hex values on `.chat-app` at ≥1400px.

## Tests

- Baseline: 603 tests, 593 passed, 9 skipped, 1 failed. The failure was `ui-components` "menu: keyboard navigation…", which timed out; it passed in the later run.
- Now: 611 tests, 602 passed, 9 skipped, 0 failed. Typecheck clean.
- New `tests/chat-list.test.ts`: times, previews, title, avatar shapes, drafts, verification, notice, virtual window, shell guards, CSS rules.
- Updated: `parent-chat-filter` (string catalogue; no middle dot) and `group-photos` (an `avatarTint` stub).
- JS 424.0 → 447.7 kB (gzip 131.1 → 139.2), mostly foundation components now used for the first time.

## Not verified

- Chromium only, mock connector. No real tablets or screen readers.
- A child never sees the list's error or loading state: the usage "checking" curtain stays up when the list fails to load (`useConversation`).
- No collapse behind a back button on short tablets with the keyboard up (the back button is the conversation's).
- Emoji picker contrast is the composer's.
- No English copy exists yet; LTR was checked with Hebrew.
