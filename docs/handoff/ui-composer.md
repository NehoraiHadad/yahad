# Composer handoff (`feat/ui-composer`)

Based on `origin/feat/ui-foundation` (de94ab8). Unmerged. `web/ui/` is unchanged.

## What changed

- **Composer** (`web/chat/Composer.tsx`, `web/styles/composer.css`): rebuilt on `web/ui`. Reply and edit bars, an attach menu stating the limits before upload, recording states, a keyboard hint and a drop zone.
- **Tray:** files from the picker, paste or drop. Each is removable by keyboard; a file that cannot be sent stays with the reason. Files go one after another through the existing media route, text and reply with the first. A proven failure stops the queue, keeps the rest and says what was sent. An unknown outcome locks that file; only "שליחה מחדש בכל זאת", behind a dialog, resends it with a new id.
- **Drafts** (`web/chat/drafts.ts`): text, reply and file names per account and chat in `localStorage`, across switches and reloads. Files stay in memory; after a reload the composer names the files to attach again. A send in flight is recorded, so a reload returns it as uncertain, never resent. Edit text is never stored. Offline drafts are kept.
- **Keyboard:** `visualViewport` lifts the composer and keeps the last message above it.
- **Emoji picker:** restyled, light and dark, a sheet below 600px, follows the page direction. Emoji data is a generated module (`node scripts/generate-emoji-data.mjs`; a test catches drift). Picker chunk 328.2 → 92.2 kB (gzip 42.3 → 27.1). Main chunk 424.0 → 449.2 kB (gzip 131.1 → 139.7): the composer is the first screen importing `web/ui`. CSS 85.2 → 90.0 kB.

## Contracts

- `drafts.ts`: `readDrafts(userId): Record<groupId, previewText>`, `subscribeDrafts(listener): () => void` (this tab and other tabs), `clearDrafts(userId?)`, `discardDraft(userId, groupId)`, plus `readDraft`, `writeDraft`, `markPending`.
- `Composer` gains optional props: `userId` (drafts are off without it), `onRestoreReply(message)`, `viewport` (the message list ref). Existing props are unchanged.

## For the coordinator to wire

1. `ConversationView`: `<Composer … userId={me.user.id} onRestoreReply={setReply} viewport={viewport} />`.
2. Explicit sign-out: `clearDrafts(me.user.id)`. Not on the idle lock or curtain, which share `logout()` today, because the design keeps drafts across a lock.
3. Confirmed revocation of a chat: `discardDraft(userId, groupId)`, after offering "העתקת הטיוטה".
4. Chat list: `readDrafts` and `subscribeDrafts` for the draft line.
5. `unicode-emoji-json` is now used only by the generator script, so it can move to `devDependencies` (`package.json` is not mine).

## Aliases no longer used

`composer.css` no longer uses `--bg`, `--border`, `--hover` or `--muted`. `Composer` no longer uses `LegacyIconButton`.

## Tests

Before: 603 tests, 594 pass, 9 skipped. After: 617 tests, 608 pass, 9 skipped, 0 fail. New: `composer-queue-drafts` and `composer-browser` (Chromium on the mock). Typecheck and build clean. Screenshots checked at all four sizes, light/dark, RTL/LTR, three themes.

## Not verified

Real iOS/Android keyboards, screen readers, Safari voice recording, real WhatsApp. Mention suggestions not built (the send API has no mention field). The recorded-voice player looked half-loaded in one dark screenshot.
