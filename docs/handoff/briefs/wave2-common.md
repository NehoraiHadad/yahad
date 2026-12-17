# Wave 2: rules for every session

Yahad (`NehoraiHadad/yahad`) is a self-hosted family WhatsApp gateway. A parent (phone) grants a child (tablet) specific chats; a child may only ever see granted chats, and revocation hides content at once. The owner asked for an end-to-end redesign with a free hand. Six sessions run in parallel on separate files and are integrated afterwards by a coordinator.

## Start

- `git fetch origin feat/ui-foundation plan/0.8-briefs`, then create your branch from the tip of `origin/feat/ui-foundation`. Node 24, `npm ci`. Record baseline test results first.
- Read `docs/DESIGN.md` (principles, components, your screen in section 4, section 5, your package in section 7), `docs/handoff/ui-foundation.md`, `docs/handoff/server-core.md` and `docs/handoff/waha-names.md`. Open `docs/design/prototype.html` and the component gallery.

## UI sessions

- Build from the `web/ui` components and tokens. No hex values, no physical sides, nothing under 13px, targets of at least 44px. Copy is Hebrew, warm and short; layout must also mirror correctly in LTR.
- Edit only the files you own. If you need a change in `web/ui/`, make the smallest backwards-compatible addition and list it in your handoff.
- Do not edit `web/ui/aliases.css` or the CSS import order in `web/main.tsx`. This overrides the foundation handoff: list the aliases you no longer use, and the coordinator removes them.
- Other owners' props stay as they are. New data you need from another area is an optional prop with a sensible fallback, listed in your handoff.
- Keep behaviour that protects the child or the message: access checks, revocation clearing, the uncertain-send protection, drafts, usage limits.
- For a server route that does not exist yet, code against `wave2-api.md` (same folder), stub it in browser tests, and hide the feature cleanly when the server answers 404.

## Never

Connect to WhatsApp or a real account (mock connector only), add a runtime dependency without clear need, weaken a security control, bump `DATABASE_SCHEMA`, edit the version, open a PR, merge, tag or release. The repository is public: no personal details.

## Checks

Typecheck, build, full test suite no worse than baseline. UI sessions: use Playwright at 390x844, 820x1180, 1180x820 and 1280x800, light and dark, RTL and LTR, all three themes on child screens. Look at the screenshots yourself and fix what is wrong. Update source-text tests that match moved code without weakening what they protect.

## Done

Typed commits (`feat(web): ...`) with trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, branch pushed to origin, and `docs/handoff/<branch name after the slash>.md` (under 500 words) committed: what changed, contracts, aliases no longer used, what the coordinator must wire, test totals before and after, and everything not verified.
