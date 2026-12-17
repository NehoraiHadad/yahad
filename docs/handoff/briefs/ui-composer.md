# Yahad UI: composer

Read `wave2-common.md` and `wave2-api.md` in this folder first (`git show origin/plan/0.8-briefs:docs/handoff/briefs/<file>`). Branch: `feat/ui-composer`.

## You own

`web/chat/Composer.tsx`, a new `web/chat/drafts.ts`, `web/EmojiStickerPicker.tsx`, `web/LazyEmojiStickerPicker.tsx`, `web/emoji*.ts`, `web/mediaPreview.ts`, `web/stickerFile.ts`, `web/voiceRecording.ts`, `web/styles/composer.css`, `web/emoji-picker.css`.

## Build

The Composer package of `docs/DESIGN.md`, section 5.3.

- A draft per account and chat, kept across chat switches and reloads, cleared on sign-out. `drafts.ts` exports `readDrafts(userId): Record<string, string>` and `subscribeDrafts(listener): () => void` for the chat list. Keep the existing offline-draft behaviour.
- Several files through picker, paste and drop, shown in a tray where each can be removed by keyboard. They are sent one after another through the existing media route. A failure stops the queue, keeps the rest and says what was sent. An uncertain send is never repeated without the explicit button.
- Reply and edit bars, voice recording states, size limits explained before upload.
- The emoji and sticker picker restyled for light and dark. Report its bundle size, and reduce it if that is simple.
- The composer never covers the last message when the on-screen keyboard opens (`visualViewport`).
