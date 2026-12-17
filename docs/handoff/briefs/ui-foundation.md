# Yahad UI foundation: tokens and shared components

## Background

Yahad (`NehoraiHadad/yahad`) is a self-hosted family WhatsApp gateway; a parent (phone) grants a child (tablet) specific chats. The owner asked for an end-to-end redesign with a free hand. A design lead delivered `docs/DESIGN.md` and a prototype on `design/spec`; `web/main.tsx` and `style.css` were split into area files on `feat/0.8`. This session builds the shared foundation alone; afterwards about six sessions restyle the areas in parallel on top of it, so its API must be stable. Nothing may be merged or released without the owner's approval.

## Task

Run `git fetch origin feat/0.8 design/spec`, then `git checkout -b feat/ui-foundation origin/feat/0.8` and `git merge origin/design/spec`. `npm ci`, Node 24. Record baseline test results first. Read `docs/DESIGN.md` fully and open `docs/design/prototype.html`.

Build the foundation the spec describes, and nothing area-specific:
1. Tokens as CSS custom properties generated from or checked against `docs/design/tokens.json` (one source, with a test that fails on drift and runs the contrast check). Light/dark via `data-scheme` on `<html>`, following the system by default with an override; migrate the existing stored dark setting; no flash of the wrong scheme under the app's CSP. Child themes via `data-theme`; the parent area always uses `mint`. Keep temporary aliases for old variable names so unmigrated screens still look right, listed in one place for later removal.
2. Self-hosted Rubik subsets per the spec, with licence text in `docs/licenses/`. No CDN.
3. Base styles: reset, type scale, focus, reduced motion, direction-neutral (logical properties; a `.flip` utility for directional icons).
4. Components in `web/ui/`: Button, IconButton, Field, Switch, Dialog, Sheet, Popover/Menu with collision handling (bottom sheet on phone), Tabs, SegmentedControl, Banner, Toast with undo, EmptyState, Skeleton, ListRow, Avatar (group = leaf, person = circle), Badge, Meter. Real focus trap and return, Escape and browser-back close the top layer, keyboard support, 44px targets. Prefer native `<dialog>`/popover where browser support suits iPadOS 16+ and older Android tablets; say what you chose. No new runtime dependency unless clearly justified.
5. A development-only gallery page, excluded from the production build, showing every component in every state, scheme, theme and direction.
6. Manifest, icons and favicon per the spec, served correctly by the app.

Do not restyle or restructure the area files (`web/auth`, `web/chat`, `web/parent`, their `styles/*.css`) beyond what the token swap requires, and check that existing screens still work. Do not edit `src/` except for what is strictly needed to serve the fonts, manifest and icons or for the CSP. Mock connector only; never connect to WhatsApp.

Tests: component behaviour (focus, Escape, back button, collision), token drift, contrast. Check with Playwright at 390x844, 820x1180, 1180x820 and 1280x800, light and dark, RTL and LTR; look at the screenshots and fix what is wrong.

Commit in logical steps with typed subjects (`feat(ui): …`) and trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Push `feat/ui-foundation`. No PR, merge into other branches, tag or release. The repository is public: no personal details.

Done = branch pushed, tests no worse than baseline, production bundle size before/after reported, and `docs/handoff/ui-foundation.md` (under 500 words) with the component API, rules for area sessions, remaining aliases and anything unverified.
