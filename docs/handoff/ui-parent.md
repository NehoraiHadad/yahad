# Handoff: ui-parent

Branch `feat/ui-parent`, from `feat/ui-foundation`. Not merged.

## What changed
- Parent area rebuilt on `web/ui`: Home, Alerts and Settings with a bottom tab bar on phones and a rail plus a children list at ≥ 1024px. Each child has Chats, Time, Account and Tablet tabs.
- The screen lives in the URL hash (`#/`, `#/alerts`, `#/settings/<section>`, `#/child/<id>/<tab>`; `web/parent/route.ts`), so reload and back keep it. `history.state` is kept for App's mode.
- Chats: Groups and Private sections, one switch per granted chat, revoked rows stay until you leave. Full-screen picker with search and a Groups/Private control that shows who already has a chat. Adding a private chat by phone: lookup, the name, then a confirmation dialog saying Yahad sends nothing to that person.
- Account: name, password, signature, word alerts (switch, word chips, and the child is told alerts are on), access pause, delete one child (dialog with consequences and the current password).
- Alerts inbox with filters, mark as read, and a detail sheet with five earlier messages.
- Settings: connection, storage, updates, appearance, home address, diagnostics, about, and the disconnect, erase and delete-family flows behind ui Dialogs. `window.confirm` and `<details>` are gone.
- Dark mode on every parent screen; the `data-scheme` light pin on `.parent-page` is removed. Owned CSS is tokens and logical properties only.
- Protections kept: confirmed-grant check, the serialized action guard, access revision checks, stale and offline locks.

## Contracts used
`wave2-api.md`: direct-lookup, direct-grant, `DELETE /parent/children/:c`, storage, safety (GET/PUT), alerts, alerts/read, SSE `alerts`. If `GET /parent/safety` answers 404, the Alerts tab, word alerts, phone add and child delete are hidden. Storage hides on its own 404. Alert context reads `GET /groups/:g/messages` with a cursor built from the alert message `{time,id}`.

## Aliases no longer used by owned files
`--bg --text --muted --border --hover --primary --green-dark`, and the `.parent-page[data-scheme]` pin.

## For the coordinator
- No App or `main.tsx` changes are needed. CSS import order is untouched.
- `ChildUsageSettings` is rendered unchanged in the Time tab.
- `ChildTabletSetup` has a new optional `navigate` prop.
- No change to `web/ui`. `SkeletonRows` shows its label only after 400ms, by design.
- Removed: the old `ChildManagement`/`GroupPicker` components, `ChildGroupSummary`, and `tests/admin-layout-browser.ts`, a manual fixture for the old hidden-checkbox list.

## Tests
- Before: 603 tests, 594 pass, 0 fail, 9 skipped.
- After: 610 tests, 601 pass, 0 fail, 9 skipped.
- One earlier full run had a single failure that did not happen again. I did not find which test it was.
- Source-text and harness tests were rewritten for the new markup with the same protections. `tests/parent-route.test.ts` is new.

## Checked
Playwright on the mock harness at 390×844, 820×1180, 1180×820 and 1280×800, light and dark, RTL and LTR, with the wave2 routes stubbed. I looked at the screenshots and fixed the rail brand, the unread badge on the rail and focus rings on screen titles. No phone screen is over two viewports except Diagnostics, whose metrics tables grow with server activity.

## Not verified
- The real server family routes (all stubbed), and alert context against a real cursor.
- Screen readers, real devices and touch gestures.
- Not built, because no API exists: lock timeout, signed-in devices, cleaning old media.
- Child screens were not checked in all three themes; the parent uses mint only.
