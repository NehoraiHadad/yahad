# Handoff: sign-in, setup and usage time (`feat/ui-auth-usage`)

On `feat/ui-foundation`. Unmerged.

## What changed

- **Sign-in** (`auth/Login.tsx`, new `auth/AuthLayout.tsx`): leaf mark, `Field`s, 52px button, error under the password (linked, announced). No light pin; every auth screen follows the device scheme. A leaf panel shows from 1024px.
- **Setup-link screens:** with no family yet, an expired or missing link gets its own screen, not a login form.
- **Setup / add child** (`FamilySetup.tsx`): an auth page and a `Sheet`. Uncertain-create lock kept.
- **Crash screen:** `EmptyState`, reference in a disclosure (`ErrorReference disclosure`). Splash, error references, inline errors and the error row use tokens.
- **Pill:** "נשארו 42 דק׳", M:SS under 2 minutes (warning), "הזמן נגמר", "הזמן מושהה". Hidden when unlimited. Announcements only at 2 and 1 minutes.
- **Curtain:** used up, timezone missing, idle, offline, tabs, server refusal. A check in flight conceals without the curtain; after 400ms a "בודקים את הזמן…" banner shows.
- **Hook (after peer review):** focus is ignored. Visible, online and not idle = active, so an unfocused side-by-side window keeps billing and receives revocations. Hidden or `pagehide` pauses (inactive heartbeat) and conceals as `checking`. On return nothing shows until a fresh lease; then `activation` bumps and grants are re-read. Returning from hidden resets the idle timer. Server untouched; `usage-budgets.md` and DESIGN (§5.4, §7, summary row) updated.
- **Time tab:** today's use with a meter, "עוד 15 דק׳ להיום" (idempotent; **no Undo**, the server cannot reverse), 15-minute stepper or "ללא הגבלה", timezone. **No 7-day chart or active days**: the server keeps neither.

## Contracts

- `useUsageBudget`: shape unchanged; `reason` gains `checking`. `formatUsagePill` added to `usageBadgeClock.ts`.
- `UsageOverlay` takes optional `theme` (fallback: saved `yachad-theme`).

## Coordinator

- `Chat.tsx`: pass `theme` to `UsageOverlay`; put the pill beside the list title.
- Scroll position after a hidden return is unverified: `useConversation` may reload the open chat while suspended.
- Unused now: `styles/ui.css` `.error-reference*`, `.inline-error > .error`, `.toast` colours, `.login-card label`; the `Login.tsx` comment in `aliases.css`. My files use no alias (`.chat-app`: `--paper`/`--ink`).

## Tests

- Before 603 (594 pass, 9 skip). After 611 (602 pass, 9 skip, 0 fail). Typecheck, build clean.
- Updated: `usage-client`, `usage-parent`, `family-ux`, `visual-qa-auth`. New cases: unfocused keeps billing, idle while unfocused, hidden conceals and pauses, nothing before verification on return, pagehide, instant used-up, stepper, no Undo.
- One `ui-components` test timed out once under load; it passes alone.

## Checked (Chromium, mock, synthetic)

At 390, 820, 1180 and 1280, light and dark, RTL and LTR: sign-in, its error, setup, expired link, crash, all curtains in three themes, pill states, banner, Time tab, add-child sheet. Results:

- No off-origin request.
- Unfocused: active heartbeats, no curtain, a revocation removes the chat live.
- Hidden: concealed, no curtain; a chat revoked meanwhile never showed on return, draft kept.
- Used up covers in about 35ms.
- Drafts survive the curtain.
- The reduced-motion fade is 1ms.

## Not verified

Real devices, screen readers, real focus and visibility changes (simulated), PWA install, Lighthouse, English copy, the Time tab inside the parent screen.
