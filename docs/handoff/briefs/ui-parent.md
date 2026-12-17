# Yahad UI: parent area

Read `wave2-common.md` and `wave2-api.md` in this folder first (`git show origin/plan/0.8-briefs:docs/handoff/briefs/<file>`). Branch: `feat/ui-parent`.

## You own

`web/parent/*`, `web/ChildAccessSettings.tsx`, `web/ChildManagement.tsx`, `web/ChildTabletSetup.tsx`, `web/GroupPicker.tsx`, `web/ConnectionGuidanceView.tsx`, `web/DiagnosticsPanel.tsx`, `web/DisconnectPanel.tsx`, `web/FamilyProgress.tsx`, `web/HomeAddress.tsx`, `web/UpdatesPanel.tsx`, `web/WahaUpgrade.tsx`, `web/childLabels.ts`, `web/childManagementState.ts`, `web/styles/parent.css`, `web/styles/ui.css`, `web/parentChatCatalog.css`, `web/child-management.css`. Render `ChildUsageSettings` inside the Time tab; another session owns its content.

## Build

The Parent package of `docs/DESIGN.md`.

- Home, Alerts and Settings with a bottom tab bar on phones and a rail on desktop. Each child has Chats, Time, Account and Tablet tabs. State lives in the URL and survives reload and back. Today this is one page of about 5,000px; no phone screen may exceed two viewports except lists.
- Chats: separate Groups and Private sections, a switch per granted chat, and a full-screen picker with search and a Groups/Private control. Show which chats another child already has.
- Add a private chat by phone number: look up, show the result and its name, and grant only after an explicit confirmation. Say plainly that Yahad sends nothing to that person.
- Account: name, password, word alerts (on/off, word list, and the fact that the child is told alerts are on), and deleting one child with a dialog that lists the consequences.
- Alerts inbox from the API contract, with filters and mark as read.
- Settings: WhatsApp connection, storage, updates, home address, diagnostics, and the existing disconnect and delete-family flows behind the dialog pattern with their current password checks.
- Dark mode on every parent screen; remove the light pin.
- Do not build switches for read receipts, typing or poll votes: the server does not support them yet.
