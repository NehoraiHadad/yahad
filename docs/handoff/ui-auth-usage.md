# Handoff: sign-in, setup and usage time (`feat/ui-auth-usage`)

Based on `origin/feat/ui-foundation`. Unmerged.

## What changed

- **Sign-in** (`web/auth/Login.tsx`, new `web/auth/AuthLayout.tsx`): leaf mark, "טוב שבאת.", `Field`s, 52px button, error under the password field (linked and announced), recovery footer. The light pin is gone: every auth screen follows the device scheme. From 1024px a quiet leaf panel sits at inline-start, so there is no longer a light block with dark page around it.
- **Setup-link screens**: with no family, an expired link ("קישור ההכנה פג") or an open setup without its private link gets its own screen instead of a login form that cannot work.
- **First-run setup / add child** (`web/FamilySetup.tsx`): setup is an auth page; adding a child is a `Sheet`. The uncertain-create lock is unchanged.
- **Crash screen** (`RenderBoundary`): `EmptyState` with the reference in a disclosure (`ErrorReference disclosure`, new optional prop). `.splash`, error references, inline errors and the error row are on tokens.
- **Time pill** (`UsageIndicator`): "נשארו 42 דק׳", M:SS under two minutes (warning), "הזמן נגמר", "הזמן מושהה". No pill for an unlimited child. Announcements still fire only at 2 and 1 minutes.
- **Curtain** (`UsageOverlay`): only for used up, timezone missing, idle, offline, too many tabs, server refusal. Copy unchanged. A check in flight never covers; after 400ms it shows "בודקים את הזמן…".
- **Hook** (`useUsageBudget`): losing focus or visibility after content was shown no longer hides it. Time stops at once (inactive heartbeat) and the pill pauses. On return the check runs silently. For a limited child the server drops access events while the lease is ended, so after the new lease the hook hides for one commit and bumps `activation`, and the conversation re-reads its grants. A server refusal still hides content; server enforcement is untouched.
- **Time tab** (`ChildUsageSettings`): today's use with a meter, "עוד 15 דק׳ להיום" (idempotent retry kept, **no Undo**: the server has no reverse), a 15-minute stepper or "ללא הגבלה", and the timezone. **No seven-day chart and no active days**: the server keeps neither.

## Contracts

- `useUsageBudget` also returns `paused` and `checking`. `usageBadgeClock.ts` exposes `useUsageSignals()` for components that are not handed the hook.
- `UsageOverlay` takes an optional `theme`; it falls back to the saved `yachad-theme`.

## For the coordinator

- Pass `theme={theme}` to `UsageOverlay` in `Chat.tsx`. Place the pill in the list header beside the title; it has a default margin.
- Re-verifying after a return briefly blanks the open chat, because `useConversation` hides on `usageVerifying`. A re-check that keeps content until the grants answer would remove that.
- **Known trade-off:** while the window is away, a chat revoked in that time stays on screen until the window returns. It disappears on return, as checked in the browser. The server refuses its content throughout.
- Old rules now unused: `styles/ui.css` `.error-reference*`, `.inline-error > .error`, `.toast` colours, `.login-card label`. `aliases.css`: the `Login.tsx` pin comment. My files use no alias: `.chat-app` in `styles/base.css` moved from `--bg`/`--text` to `--paper`/`--ink`.

## Tests

- Before: 603 (594 passed, 9 skipped). After: 611 (602 passed, 9 skipped, 0 failed). Typecheck and build are clean.
- `usage-client`, `usage-parent`, `family-ux` and `visual-qa-auth` were updated for the new behaviour and markup. New cases cover blur without a curtain, silent return with grant re-verification, unlimited return, refusal while away, a failed return check, instant used-up, the stepper, and no Undo.
- `ui-components` "menu" timed out once under CPU load and passed alone.

## Checked in Chromium (mock connector, synthetic data)

Covered at 390, 820, 1180 and 1280, light and dark, RTL and LTR: sign-in, sign-in error, setup, setup pending, expired link, crash, every curtain reason in all three themes, the pill states, the check banner, the Time tab and the add-child sheet. Results:

- No request leaves the origin.
- Blur shows "הזמן מושהה" with no curtain.
- Used up covers in about 35ms.
- Drafts survive the curtain.
- With reduced motion, the curtain fade is 1ms.

## Not verified

- Real devices, screen readers and real focus loss: headless focus was simulated.
- PWA install and the Lighthouse check.
- English copy (LTR keeps Hebrew).
- The parent area around the Time tab: Parent still pins light.
