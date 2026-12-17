# Handoff: sign-in, setup and usage time (`feat/ui-auth-usage`)

Based on `origin/feat/ui-foundation`. Unmerged.

## What changed

- **Sign-in** (`auth/Login.tsx`, new `auth/AuthLayout.tsx`): leaf mark, `Field`s, 52px button, error under the password (linked, announced). No light pin; every auth screen follows the device scheme. A leaf panel appears from 1024px.
- **Setup-link screens:** with no family, an expired or link-less setup gets its own screen instead of a useless login form.
- **Setup / add child** (`FamilySetup.tsx`): an auth page and a `Sheet`. The uncertain-create lock is kept.
- **Crash screen:** `EmptyState`, reference in a disclosure (`ErrorReference disclosure`). Splash, error references, inline errors and the error row use tokens.
- **Pill:** "נשארו 42 דק׳", M:SS under 2 minutes (warning), "הזמן נגמר", "הזמן מושהה". None when unlimited. Announcements only at 2 and 1 minutes.
- **Curtain:** used up, timezone missing, idle, offline, tabs, server refusal. A check in flight never covers; after 400ms a "בודקים את הזמן…" banner shows.
- **Hook:** blur or hide after content was shown keeps it; time stops (inactive heartbeat) and the pill pauses. The return check is silent. For a limited child the server drops access events while the lease is ended, so after the new lease the hook bumps `activation` and grants are re-read. Refusals still hide content; the server is untouched.
- **Time tab:** today's use with a meter, "עוד 15 דק׳ להיום" (idempotent; **no Undo**, the server cannot reverse), 15-minute stepper or "ללא הגבלה", timezone. **No 7-day chart or active days**: the server keeps neither.

## Contracts

- `useUsageBudget` adds `paused` and `checking`; `useUsageSignals()` (`usageBadgeClock.ts`) exposes them.
- `UsageOverlay` takes optional `theme` (fallback: saved `yachad-theme`).

## Coordinator

- `Chat.tsx`: pass `theme` to `UsageOverlay`; put the pill beside the list title.
- After a return the open chat blanks briefly, because `useConversation` hides on `usageVerifying`. Keeping content until the grants answer would fix it.
- **Trade-off:** a chat revoked while the window is away stays visible until return (then it goes; checked in the browser). The server refuses its content meanwhile.
- Unused now: `styles/ui.css` `.error-reference*`, `.inline-error > .error`, `.toast` colours, `.login-card label`; the `Login.tsx` comment in `aliases.css`. My files use no alias (`.chat-app`: `--paper`/`--ink`).

## Tests

- Before 603 (594 pass, 9 skip). After 611 (602 pass, 9 skip, 0 fail). Typecheck and build clean.
- Updated: `usage-client`, `usage-parent`, `family-ux`, `visual-qa-auth`. New cases: blur without curtain, silent return with re-verify, unlimited return, refusal while away, failed return check, instant used-up, stepper, no Undo.
- `ui-components` "menu" timed out once under load; passes alone.

## Checked (Chromium, mock, synthetic)

At 390, 820, 1180 and 1280, light and dark, RTL and LTR: sign-in, its error, setup, expired link, crash, all curtains in three themes, pill states, banner, Time tab, add-child sheet. Results:

- No off-origin request.
- Blur shows no curtain.
- Used up covers in about 35ms.
- Drafts survive the curtain.
- The reduced-motion fade is 1ms.

## Not verified

Real devices, screen readers, real focus loss (simulated), PWA install and Lighthouse, English copy, and the Time tab inside the parent screen (still pinned light).
