# Yahad UI: sign-in, setup and usage time

Read `wave2-common.md` and `wave2-api.md` in this folder first (`git show origin/plan/0.8-briefs:docs/handoff/briefs/<file>`). Branch: `feat/ui-auth-usage`.

## You own

`web/auth/*`, `web/FamilySetup.tsx`, `web/UsageBudget.tsx`, `web/ChildUsageSettings.tsx`, `web/useUsageBudget.ts`, `web/usageBadgeClock.ts`, `web/app/RenderBoundary.tsx`, `web/ErrorReference.tsx`, `web/ErrorToast.tsx`, `web/styles/auth.css`, `web/styles/base.css`, `web/usage-budget.css`.

## Build

The Auth and Usage packages of `docs/DESIGN.md`, sections 4, 5.4 and 7.

- Known defect to fix: the sign-in page is pinned to light but inherits the dark ink colour, so on a dark device its headings and labels are almost invisible. Support dark properly and remove the pin.
- Sign-in, first-run setup, expired-link and crash screens, all in both schemes.
- The time pill and its states. The curtain covers content only when time has really stopped (used up, timezone missing, server check failed), never because the window lost focus; that shows a small "paused" pill. Server-side enforcement stays exactly as it is, and content must still be hidden when the server refuses it.
- The parent's Time tab content (`ChildUsageSettings`): limit stepper, timezone, today's use, one-off extra time with Undo only if the server can really undo it. The seven-day chart only if the server already has the data; otherwise leave it out and say so.
