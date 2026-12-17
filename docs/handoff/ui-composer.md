# Composer handoff (`feat/ui-composer`)

Based on `origin/feat/ui-foundation` (de94ab8). Unmerged. `web/ui/` is unchanged.

## What changed

- **Composer** (`web/chat/Composer.tsx`, `web/styles/composer.css`): rebuilt on `web/ui`: reply and edit bars, limits stated before upload, recording states, drop zone.
- **Tray:** files from the picker, paste or drop. Keyboard-removable; unsendable files show why. Sent one by one via the media route, text with the first. A failure stops the queue and says what was sent. An unknown outcome is resent only from a dialog, with a new id.
- **Drafts** (`web/chat/drafts.ts`): text, reply and file names per account and chat in `localStorage`. Files stay in memory; after a reload the composer names them. A reload mid-send returns uncertain. Edit text is never stored.
- **Leaving mid-send:** each outcome goes through `settleSend`, which updates the stored draft and kept files whether or not a composer is mounted; a mounted one follows the same transition. Back while it runs: busy, unsendable. Decision: leaving stops a queue after the file in flight; the rest wait with "נשלחו X מתוך Y". An unknown file shows "לא ברור אם נשלח".
- **Keyboard:** `visualViewport` lifts the composer and keeps the last message above it.
- **Emoji picker:** restyled, a sheet below 600px. Emoji data is generated (`scripts/generate-emoji-data.mjs`; a test catches drift). Picker chunk 328.2 → 92.2 kB (gzip 42.3 → 27.1). Main chunk 424.0 → 451.4 kB (gzip 131.1 → 140.5): first screen importing `web/ui`. CSS 85.2 → 90.0 kB.

## Contracts

- `drafts.ts`: `readDrafts(userId): Record<groupId, previewText>`, `subscribeDrafts(listener): () => void`, `clearDrafts(userId?)`, `discardDraft(userId, groupId)`, plus `readDraft`, `writeDraft`, `markPending`, and the send lifecycle `beginSend`, `sendInFlight`, `settleSend`, `onSendSettled`, `noteSend`. `clearDrafts` also forgets sends in flight; one settling after sign-out writes nothing.
- `Composer` gains optional props: `userId` (drafts are off without it), `onRestoreReply(message)`, `viewport` (the message list ref). Existing props are unchanged.

## For the coordinator to wire

1. `ConversationView`: `<Composer … userId={me.user.id} onRestoreReply={setReply} viewport={viewport} />`.
2. Explicit sign-out: `clearDrafts(me.user.id)`. Not on the idle lock, which shares `logout()` today.
3. Confirmed revocation of a chat: `discardDraft(userId, groupId)`, after offering "העתקת הטיוטה".
4. Chat list: `readDrafts` and `subscribeDrafts` for the draft line.
5. `unicode-emoji-json` can move to `devDependencies` (generator only).

## Aliases no longer used

`composer.css` no longer uses `--bg`, `--border`, `--hover` or `--muted`. `Composer` no longer uses `LegacyIconButton`.

## Tests

Before: 603 tests, 594 pass, 9 skipped. After: 635 tests, 626 pass, 9 skipped, 0 fail. New: `composer-queue-drafts` (incl. leaving mid-send: 3 kinds × 3 outcomes × back before/after) and `composer-browser` (Chromium on the mock). Typecheck and build clean. Screenshots checked at all four sizes, light/dark, RTL/LTR, three themes.

## Not verified

Real iOS/Android keyboards, screen readers, Safari voice recording, real WhatsApp. Mention suggestions not built (the send API has no mention field). The recorded-voice player looked half-loaded in one dark screenshot. The "busy" and "לא ברור אם נשלח" states after coming back are unit-tested, not screenshotted.
