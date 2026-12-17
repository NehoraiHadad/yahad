# Yahad lead UI/UX designer: full design spec

## Background

Yahad (`NehoraiHadad/yahad`) is a self-hosted family WhatsApp gateway. A parent (mostly on a phone) links WhatsApp and grants a child specific chats, groups or private; the child (mostly on a tablet) reads and writes there. The owner gave a free hand to redesign end to end, covering every screen and element, and wants an expert's point of view. Other sessions are splitting `web/main.tsx` and fixing the server, so this session delivers the spec and prototype that implementation sessions will follow. The base is `feat/waha-message-actions`, not `main`.

## Task

You are the lead UI/UX designer. Have a point of view; avoid templated defaults. If a frontend-design or design skill is available, load it.

FIRST: `git fetch origin feat/waha-message-actions && git checkout -b design/spec origin/feat/waha-message-actions`, `npm ci`, Node 24. Run the app ONLY with the MOCK connector on loopback with a temp data dir, and capture real screenshots with Playwright/Chromium (phone 390x844, tablet 820x1180 and 1180x820, desktop 1280; light and dark). Never connect to WhatsApp.

An audit already found: message menu opens off-screen; chat picking is buried 3,000px down the parent page; the parent phone page is one 5,090px scroll; dark mode is broken (parent area ignores it, emoji picker 1.18:1); text of 8-12px at about 3:1; own bubbles on the wrong side (they belong at inline-end; design choices are yours); the "time paused" curtain covers the screen on any blur; chat chrome crowds content; duplicate search styling; targets under 44px; confirmation shown off-screen; destructive actions as 10px links with native confirm; list times without dates; 196 hex values, 32 radii, about 35 font sizes. Keep: sage identity and logo, warm Hebrew copy, three child themes (mint, lilac, peach), flairs, optional effects, wallpapers, reduced motion, uncertain-send protection, immediate hiding on revocation.

Design rules must be script- and direction-neutral: logical properties only; Hebrew/RTL is one parameter set, not the rule. WCAG 2.1 AA. It must feel fast on an older tablet: no heavy blur or large font payloads; fonts self-hosted and licence-checked, no CDN.

New features to design for: unread divider; jump to quoted message and search result; media gallery and in-app viewer; clickable links; mentions; multi-file/paste/drop; per-chat drafts; choosing chats with clear Groups and Private sections, plus adding a private chat by phone number; per-child detail (Chats, Time, Account, Tablet tabs); deleting one child; storage status; parent word-alert settings and inbox with a child-visible notice; a child's "show my parent" action; opt-in switches for features visible to others (read receipts, typing, polls); installable app icon/manifest.

Deliver on the branch:
1. `docs/DESIGN.md`, the concise single source of truth: principles; tokens with exact values for light/dark and three themes plus computed contrast; type, spacing, radius, elevation, motion; component specs (button, field, dialog, sheet, menu, tabs, banner, toast, empty/loading/error, list row, bubble, composer) with states; layout per screen and form factor; interaction and focus rules; copy guidance; and what each implementation package (auth, chat list/shell, conversation, composer, parent, usage) must build, with acceptance checks.
2. A self-contained HTML prototype under `docs/design/` (no external requests, synthetic content) of the key screens: child list, conversation with menu open, composer, parent home, child detail, sign-in, in light and dark. View screenshots of it yourself, criticize them and iterate at least twice. Keep total additions under 400KB, no large images.
Do NOT change `web/` or `src/`.

Commit with typed subjects (`docs(design): …`) and trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; push `design/spec` to origin. No PR, merge, tag or release. The repository is public: no personal details.

Done = branch pushed; `docs/DESIGN.md` starts with a short summary of the design idea, the main choices and why, what the owner might reasonably object to, and what could not be checked.
