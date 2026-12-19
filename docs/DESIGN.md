# Yahad design (0.8)

The single source of truth for how Yahad looks and behaves. Colour values live in [`design/tokens.json`](design/tokens.json). [`design/tools/contrast.mjs`](design/tools/contrast.mjs) checks them, and [`design/prototype.html`](design/prototype.html) shows them: open it in any browser. It makes no network requests and uses synthetic content only.

## Summary

**The idea: a walled garden with two gates.** Yahad is a small, calm place that a parent fences and a child lives in. The child's side is *the room*: warm, themed, and built for a tablet held in two hands. The parent's side is *the gate*: one sage palette, built for a phone, and focused on one task per screen. The two sides share one token system and one set of components. Only the child's side changes colour.

**One memorable thing: the leaf.** The sage logo becomes a shape. A bubble is a leaf: two opposite corners are pointed (5px) and two are round (20px). Your own leaf points toward the inline-end side, and other people's leaves are mirrored. Avatars use the same shape to carry meaning: **a group is a leaf and a person is a circle**, so a list row tells you what kind of chat it is before you read it. The sign-in mark and the app icon are leaves too. Everything else stays quiet: flat surfaces, hairlines, one accent per theme, no gradients and no blur.

**Main choices, and why**

| Choice | Why |
|---|---|
| Own messages at **inline-end**, others at inline-start | This is what every chat app does in the reader's direction (left in Hebrew, right in English). The audit found them on the wrong side. |
| **Rubik variable**, self-hosted, Hebrew and Latin subsets (9 KB + 35 KB woff2, OFL-1.1) | Its rounded terminals match the leaf. One family covers 300 to 800 weight with no extra files. The browser loads the Latin subset only when Latin text appears, via `unicode-range`. |
| **7 type sizes, 7 spaces, 5 radii, 3 elevations**, all tokens | These replace about 35 font sizes, 32 radii and 196 hex values. Nothing below 13px. Secondary text (`ink-2`) is at least 5.4:1 on every surface it sits on. |
| Parent = **bottom tab bar on phone, rail on desktop**. Child detail = **tabs** (Chats, Time, Account, Tablet) | Today the parent page is one 5,090px scroll, with chat picking 3,000px down. Now every task is at most two taps from Home. |
| Message actions: **bottom sheet on phones, anchored popover elsewhere**, always clamped to the viewport | Fixes the off-screen menu. A sheet is also easier to reach with a thumb. |
| The time-paused **curtain only when time is really stopped** (used up, idle, setup, too many tabs). A window that only loses focus keeps counting and shows its content | Today the curtain covers the screen whenever the window loses focus. |
| Destructive actions = **outlined danger button → dialog** that names the consequences, with a solid danger button | Replaces 10px links and native `confirm()`. |
| Dark mode follows the system by default, can be overridden in settings, and **covers parent screens too** | The audit found the parent area ignoring dark mode. |
| Shadows are flat in light mode and become hairline outlines in dark mode. **No `backdrop-filter`** | Older tablets drop frames on blur. Outlines read better on dark surfaces. |

**What the owner might reasonably object to**

- **Rubik replaces the system font.** It adds 9 to 44 KB and one licence file. If any extra download is too much, `--font` falls back to the system stack and nothing else changes, but the leaf loses its matching type.
- **Leaf bubbles instead of the familiar tail.** This is the one deliberate risk. The fallback is a single token change: set `--r-tip` to `--r-leaf` and the bubbles become plain rounded rectangles.
- **Own bubbles move to the left in Hebrew.** People used to the current build will notice. It is correct for RTL and matches WhatsApp, which the child also sees.
- **The parent gets a bottom tab bar.** That is a familiar pattern, chosen on purpose: the parent area is a tool, so the identity is spent on the child side.
- **The word-alert notice is always shown to the child**, in the list footer and in "My space". Some parents may want it hidden. This spec says no: an alert system the child cannot see erodes the trust the product rests on.
- **Read receipts, typing and poll votes start ON** for every child (the owner's decision). Each shows something to other people as the parent's account, so each has its own switch with its consequence, and the child is told once what reading and typing show.

**What could not be checked**

- I did not test on real older tablets. Performance rules (no blur, ≤ 44 KB fonts, transform/opacity-only animation) come from known costs, not from measurements.
- I did not run screen readers. Roles and labels are specified and present in the prototype, but VoiceOver, TalkBack and NVDA output is unverified.
- Contrast was computed for token pairs, not for every pixel. Media overlays and user wallpapers are checked by rule (scrim behind text), not by measurement.
- The LTR rendering in the prototype keeps Hebrew copy, so it proves the layout mirrors, not that English copy fits. No English strings exist yet.
- Real WhatsApp data was never used. Long names, 200-member groups and very long messages are covered by rules (truncation, wrapping), not by real samples.
- The prototype was viewed in Chromium only, at the sizes below, in light and dark.

Current-state screenshots were taken from the mock connector on loopback (phone 390×844, tablet 820×1180 and 1180×820, desktop 1280, light and dark). They confirm the audit: dark mode is ignored and the parent page is one long scroll. They are not committed, to stay under the size budget.

---

## 1. Principles

1. **Direction-neutral by construction.** Use logical properties only (`margin-inline-start`, `inset-inline-end`, `border-start-end-radius`, `text-align: start`). No `left`/`right` in CSS or JS. Hebrew/RTL is one parameter set (`dir`, `lang`, copy, date formats), not the default the code assumes. Icons with a direction (back, send, reply, chevron) mirror with `[dir=rtl] .flip { transform: scaleX(-1) }`. Times, numbers and phone numbers go in `<bdi>` or `dir="ltr"`.
2. **One task per screen for the parent, one glance for the child.** If a screen needs more than one scroll on a phone to reach its main action, split it.
3. **Show what others see.** Anything that reaches other people (sending, reactions, read receipts, typing, poll votes, "show my parent") is explicit, labelled and reversible where it can be.
4. **Calm by default; delight is opt-in.** Effects, flairs and wallpapers stay. Motion only answers an action. `prefers-reduced-motion` turns movement into a fade.
5. **Never lose words.** Drafts are kept per chat. A send whose result is uncertain is never sent again silently (keep the existing protection). Revoking a chat hides it immediately, mid-sentence if need be, and the draft stays on the device.
6. **Accessible is the baseline.** WCAG 2.1 AA, touch targets ≥ 44px (48px in the child's conversation), visible focus everywhere, nothing conveyed by colour alone.
7. **Fast on old hardware.** No blur, no large images in the UI, no font over 44 KB, animate only `transform` and `opacity`, and lists over 200 rows are virtualised.

## 2. Tokens

The CSS custom properties keep the names below. The implementation exposes them on `:root[data-scheme]` and `[data-theme]` exactly as `tools/build-prototype.mjs` generates them.

### 2.1 Colour

Base colours are shared by every theme. Theme colours change only the accent family, your own bubble and the conversation background. The parent area always uses `mint`.

| Token | Light | Dark | Use |
|---|---|---|---|
| `paper` | `#F4F6F1` | `#101915` | Page background |
| `surface` | `#FFFFFF` | `#17221E` | Cards, list pane, app bars, others' bubbles |
| `sunken` | `#E9EEE7` | `#0B120F` | Search, composer box, meter track |
| `raised` | `#FFFFFF` | `#1F2C27` | Menus, sheets, dialogs, toast-adjacent surfaces |
| `line` | `#D6DED7` | `#2A3933` | Dividers (decorative, no contrast duty) |
| `line-strong` | `#768A80` | `#667A71` | Field, switch and checkbox outlines (≥ 3:1) |
| `ink` | `#1B2D26` | `#E4ECE7` | Text |
| `ink-2` | `#4A5E55` | `#A5B6AD` | Secondary text, times, icons |
| `scrim` | `rgba(16,28,23,.44)` | `rgba(0,0,0,.6)` | Behind sheets and dialogs |
| `danger` / `danger-soft` | `#B3261E` / `#FCE9E7` | `#FF8F84` / `#3B1A17` | Destructive actions, errors |
| `warning` / `warning-soft` | `#7A5200` / `#FBF0D5` | `#F0C567` / `#33280F` | Near limits, uncertain send |
| `info` | `#1E66A6` | `#7DBDF2` | Read ticks only |
| `alert` / `alert-soft` | `#8A3FA0` / `#F4E8F8` | `#DDA6EE` / `#33213A` | Word alerts and the parent inbox (distinct from danger: an alert is not an error) |

| Theme token | mint L / D | lilac L / D | peach L / D |
|---|---|---|---|
| `accent` | `#16705D` / `#7AD0AF` | `#6B5397` / `#C5B0EA` | `#9E4F38` / `#F2B697` |
| `accent-strong` | `#0F5747` / `#A2E2C8` | `#523C7A` / `#DACBF4` | `#7E3C29` / `#F8CDB6` |
| `on-accent` | `#FFFFFF` / `#0B1F17` | `#FFFFFF` / `#1D1530` | `#FFFFFF` / `#2A170E` |
| `accent-soft` | `#DAECE2` / `#1D3A2F` | `#ECE4F6` / `#2F2645` | `#F8E3D7` / `#3D2A20` |
| `own` (own bubble) | `#D9EDDF` / `#1E3B30` | `#E9E0F5` / `#332949` | `#F7E1D4` / `#432E23` |
| `chat-bg` | `#EDF2EA` / `#0D1512` | `#F2EEF6` / `#13111A` | `#F7F0E9` / `#16110E` |

Avatar tints (`t1` to `t4`, light and dark) are in the prototype CSS. They are picked from a hash of the chat id, and their letters are ≥ 7:1.

**Scheme.** `data-scheme` is `light` or `dark`, set from `prefers-color-scheme` unless the user chose one in settings (child: "My space", parent: Settings). It applies to every screen, the emoji picker included. `<meta name="theme-color">` follows `surface`.

### 2.2 Computed contrast (WCAG 2.1)

Generated by `node docs/design/tools/contrast.mjs --markdown`. The script exits 1 if any pair misses its target, so run it in CI after any token change. All 138 pairs pass.

| Pair | Use | Min | mint-light | mint-dark | lilac-light | lilac-dark | peach-light | peach-dark |
|---|---|---|---|---|---|---|---|---|
| `ink on paper` | body text on page | 4.5 | 13.31 | 14.89 | 13.31 | 14.89 | 13.31 | 14.89 |
| `ink on surface` | body text on cards, other bubbles | 4.5 | 14.48 | 13.59 | 14.48 | 13.59 | 14.48 | 13.59 |
| `ink on own` | text in own bubble | 4.5 | 11.81 | 10.13 | 11.34 | 11.23 | 11.50 | 10.55 |
| `ink on chat-bg` | day separator text | 4.5 | 12.75 | 15.40 | 12.65 | 15.54 | 12.82 | 15.57 |
| `ink-2 on paper` | secondary text on page | 4.5 | 6.38 | 8.44 | 6.38 | 8.44 | 6.38 | 8.44 |
| `ink-2 on surface` | secondary text, times in other bubbles | 4.5 | 6.95 | 7.71 | 6.95 | 7.71 | 6.95 | 7.71 |
| `ink-2 on own` | times in own bubble | 4.5 | 5.67 | 5.74 | 5.44 | 6.37 | 5.52 | 5.98 |
| `ink-2 on sunken` | secondary text on sunken fields | 4.5 | 5.90 | 8.93 | 5.90 | 8.93 | 5.90 | 8.93 |
| `ink-2 on accent-soft` | secondary text on selected row | 4.5 | 5.65 | 5.83 | 5.62 | 6.67 | 5.61 | 6.38 |
| `accent on paper` | accent text and links on page | 4.5 | 5.50 | 9.79 | 5.83 | 9.19 | 5.32 | 10.17 |
| `accent on surface` | links in other bubbles, sender names | 4.5 | 5.98 | 8.93 | 6.35 | 8.39 | 5.79 | 9.28 |
| `accent-strong on own` | links in own bubble | 4.5 | 6.92 | 8.27 | 7.19 | 8.90 | 6.50 | 8.71 |
| `accent-strong on accent-soft` | text on selected row, chips | 4.5 | 6.90 | 8.39 | 7.43 | 9.32 | 6.61 | 9.29 |
| `on-accent on accent` | primary button label | 4.5 | 5.98 | 9.38 | 6.35 | 8.96 | 5.79 | 9.71 |
| `accent on chat-bg` | unread divider line and badge | 3 | 5.27 | 10.12 | 5.54 | 9.59 | 5.12 | 10.63 |
| `line-strong on surface` | field and switch outlines | 3 | 3.67 | 3.57 | 3.67 | 3.57 | 3.67 | 3.57 |
| `line-strong on paper` | control outlines on page | 3 | 3.38 | 3.91 | 3.38 | 3.91 | 3.38 | 3.91 |
| `danger on surface` | danger text and button outline | 4.5 | 6.54 | 7.41 | 6.54 | 7.41 | 6.54 | 7.41 |
| `danger on danger-soft` | error banner text | 4.5 | 5.59 | 7.07 | 5.59 | 7.07 | 5.59 | 7.07 |
| `warning on warning-soft` | warning banner text | 4.5 | 6.11 | 8.88 | 6.11 | 8.88 | 6.11 | 8.88 |
| `alert on alert-soft` | word-alert chip | 4.5 | 5.38 | 7.58 | 5.38 | 7.58 | 5.38 | 7.58 |
| `info on own` | read ticks in own bubble | 3 | 4.89 | 6.05 | 4.69 | 6.71 | 4.76 | 6.31 |

### 2.3 Type

Family: `"Rubik", system-ui, "Segoe UI", "Noto Sans Hebrew", Arial, sans-serif`. Self-host `@fontsource-variable/rubik` (OFL-1.1, Copyright 2015 The Rubik Project Authors): only `rubik-hebrew-wght-normal.woff2` and `rubik-latin-wght-normal.woff2`, `font-display: swap`, `font-weight: 300 800`, with the `unicode-range` values from that package. Add the OFL text to `docs/licenses/`. No CDN. No italics: Hebrew has no true italic, so emphasis is weight.

| Token | Size / line height | Weight | Use |
|---|---|---|---|
| `--fs-caption` | 13px / 1.35 | 400–600 | Times, badges, hints. Never body copy. |
| `--fs-small` | 14px / 1.45 | 400–500 | Previews, secondary lines, sender names |
| `--fs-body` | 16px / 1.5 | 400 | Body, buttons, fields |
| `--fs-message` | 17px / 1.45 | 400 | Message text, composer input |
| `--fs-title` | 20px / 1.25 | 600 | App bar titles, section titles, dialog titles |
| `--fs-heading` | 24px / 1.25 | 600 | Page headings ("My chats", "Children") |
| `--fs-display` | 32px / 1.15 | 600 | Sign-in and parent greeting only |

Sizes are in rem (16px base) and respect browser zoom. Numbers that change (timers, counts) use `font-variant-numeric: tabular-nums`. Lines are ≤ 70ch. Letter-spacing is 0, except −0.01em for display.

### 2.4 Space, radius, elevation, motion, layers

- **Space:** `--s1` 4, `--s2` 8, `--s3` 12, `--s4` 16, `--s5` 24, `--s6` 32, `--s7` 48 (px). Use no other values. Use the gap between items, not margins on them.
- **Radius:** `--r-s` 8 (chips, quotes), `--r-m` 12 (buttons, fields, rows), `--r-l` 20 (cards, sheets, dialogs, menus), `--r-full` (pills, avatars, switches), and the leaf: `--r-leaf` 20 with `--r-tip` 5 on opposite corners.
  - Others' bubble: start-start and end-end are tips.
  - Own bubble: start-end and end-start are tips.
  - A message that continues the same sender's run rounds its top tip.
  - Group avatar: start-end and end-start are tips.
- **Elevation:**
  - `--e1` hairline shadow (bubbles, cards).
  - `--e2` popovers and menus: `0 6px 20px rgb(16 28 23/.14), 0 1px 3px rgb(16 28 23/.08)`.
  - `--e3` sheets and dialogs: `0 18px 48px rgb(16 28 23/.22)`.
  - In dark mode, every level adds `0 0 0 1px var(--line)` and the shadow becomes black at .5 to .6.
- **Motion:**
  - Durations: `--t-fast` 120ms (hover, press), `--t-base` 200ms (switch, popover, toast), `--t-slow` 320ms (sheet, pane).
  - Easing: `cubic-bezier(.2,.7,.2,1)` going in, linear 120ms opacity going out.
  - Animate only `transform` and `opacity`.
  - Reduced motion: durations become 1ms and sheets and popovers fade instead of moving.
  - Effects ("קצת קסם בתנועה") stay opt-in and are also disabled by reduced motion.
- **Layers:** content 0, sticky bars 10, popover 20, scrim and sheet/dialog 30, toast 40, usage curtain 50.
- **Breakpoints (by width, not device):**
  - `compact` < 600: one pane, sheets for menus.
  - `medium` 600–1023: child gets two panes with a 320px list. The parent stays single-column, max 640px, centred.
  - `expanded` ≥ 1024: child list 360px. The parent gets a rail, a list and detail.
  - Heights under 560 (a landscape phone) use compact chrome: app bar 52px, no composer hint row.

## 3. Components

Each component lists its anatomy, its states and its rules. A state that is not listed does not exist. Every interactive component has: default, hover (pointer only), pressed, focus-visible (3px `accent` outline, 2px offset) and disabled (`opacity .45`, `aria-disabled`, still focusable when it needs to explain why).

- **Button.** `primary` (accent fill, `on-accent` label): one per view. `secondary`: surface with `line-strong` outline. `quiet`: accent text, for inline and low-emphasis actions. `danger`: danger outline, which opens a confirmation. `danger solid`: only inside a confirmation dialog.
  - Sizes: 44px, or 52px (`lg`) for sign-in and the sheet's main action. Padding 16px. Radius `--r-m`.
  - Label: a verb plus an object ("מחיקת החשבון", "בחירת שיחות"). Never "אישור" or "שליחה" alone in a dialog.
  - Loading: keep the width, swap the label for a 16px spinner plus the same verb in `aria-live`, and block double taps.
- **Icon button.** 44×44 hit area. The icon is 24px with stroke 2, coloured `ink-2`, and turns `ink` with a `sunken` circle on hover. Every icon button needs an `aria-label`. The `filled` variant (48px, accent) is used for send and record only.
- **Field.**
  - Label above the field. Hint below in `ink-2`, linked with `aria-describedby`.
  - Control 48px high with a 1px `line-strong` outline. Focus: the outline turns accent, plus a 1px ring.
  - Error: danger outline and ring, plus a hint with an ✕ icon and text that says what to do. Errors appear after blur or submit, not while typing.
  - Password: a show/hide icon button inside the field.
  - Phone: `type=tel` with `dir="ltr"`, accepts paste with spaces and dashes, and shows the normalised number before saving.
- **Search.** One style everywhere: a `sunken` pill, 44px high, with a search icon at the start and a clear ✕ at the end once there is text. There are no other search styles (the audit found two).
- **Switch.** 52×32, `role="switch"`, and the label is the whole row. Off: outlined, with the thumb at inline-start. On: accent fill, with the thumb at inline-end. A secondary line under the label explains the consequence. A switch applies at once; if the save fails it flips back and an inline error appears under its row.
- **Checkbox.** 24px box with a 2px outline. Used only for "I understand" acknowledgements and multi-select in the chat picker.
- **Tabs.** 48px tall, with an accent text plus a 3px underline at block-end for the selected tab. Tabs are `role="tablist"` and switch with the arrow keys (direction-aware). Tabs scroll horizontally when they don't fit, and never wrap. The tab state is in the URL (`#/child/<id>/time`).
- **Dialog.** For decisions only (confirm, destroy). Centred, max 420px, `--r-l`, `--e3`, over the scrim.
  - Contents: title as a question, a body with the consequences as a list, then actions at inline-end: secondary first, then primary or danger.
  - `role="alertdialog"` when destructive. Focus starts on the least destructive action. Escape and the scrim cancel.
  - Irreversible deletes also need the "הבנתי שזה סופי" checkbox before the danger button works.
- **Sheet.** Bottom sheet for compact widths: a grab handle, a header (title plus a close icon button), then content, all ≤ 85% of the viewport height. Dismiss by swiping down, tapping the scrim, Escape or close. Focus is trapped inside, and returns to the trigger when the sheet closes.
- **Menu / popover.** `raised`, `--r-l`, `--e2`, 8px padding, rows 44px high.
  - It opens next to the thing that triggered it, with an 8px gap. It prefers block-start, flips to block-end, shifts along the inline axis, and always stays inside the viewport minus 8px. Below 600px wide, use a sheet instead.
  - Arrow keys move between items, Home/End jump to the first or last item, and typing selects by first letter.
  - Destructive items are danger-coloured and come last, after a divider.
- **Banner.** Inline, in the flow, never floating. Four tones: info (accent-soft), warning, error and alert. Layout: icon, then a title line plus one sentence, then an optional action at inline-end. Banners persist until their condition ends. They are used for connection state, uncertain sends and storage near full.
- **Toast.** For the result of an action that happened elsewhere, or that can be undone.
  - `ink` background with `paper` text. Placed at block-end, centred, above the composer or tab bar and never off-screen, max 420px wide.
  - It stays 5s plus 1s per 10 words, and hovering or focusing it pauses the timer. It has `role="status"`.
  - At most one at a time: a new toast replaces the old one.
  - Confirmations of a form save are **inline, next to the button** ("נשמר."), not a toast. The audit found a confirmation shown off-screen.
- **Empty, loading and error states.** Every list and pane has all three.
  - Empty: one sentence plus one action ("עוד אין שיחות. ההורה בוחר אותן מהטלפון שלו.").
  - Loading: skeleton rows with the real geometry, no shimmer when reduced motion is on, and a spinner only if loading takes over 400ms.
  - Error: what happened, plus a retry button, plus the error reference (existing `ErrorReference`) in a disclosure.
- **List row.**
  - Min height 72px with padding 12/8 and a 48px avatar (leaf for groups, circle for people).
  - Line 1: name (16/600, ellipsis) and time (13, `ink-2`; accent and 600 when the chat is unread).
  - Line 2: preview (14, `ink-2`) and the unread badge.
  - The sender prefix is `ink` 500. A draft is shown as `טיוטה:` in accent 600, followed by the draft text.
  - Selected: `accent-soft` background. The whole row is one button whose accessible name includes the unread count.
  - **Times:** use `Intl` for the locale.
    - Today: time (`16:42`).
    - Yesterday: "אתמול".
    - Within the last 6 days: the short weekday ("יום ג׳").
    - Otherwise: the short date (`12.11.26`).
    - The full date and time go in `title` and in the accessible name.
- **Bubble.**
  - Max width `min(78%, 560px)`, padding 8/12/6, `--fs-message`, with the leaf radii.
  - Others: `surface`, with the sender name in accent (group chats only, first message of a run).
  - Own: `own` colour, at inline-end.
  - Meta row at inline-end: time (13, `ink-2`), plus ticks (sent `ink-2`, read `info`) when receipts are visible.
  - States: sending (clock icon), sent, delivered, read, failed (danger icon plus "לא נשלחה, לנסות שוב?"), uncertain (warning: "לא ברור אם נשלחה", and **no automatic retry**), edited (the word "נערכה" in meta), deleted (italics are not available, so use `ink-2` text "ההודעה נמחקה").
  - Focus or menu target: 3px accent ring. Jump target: 3px warning ring that fades after 1.6s.
  - Runs: 2px between messages of a run, 8px between runs. A day separator chip (`surface`, `ink`, 13/500) shows "היום", "אתמול" or the date.
  - **Links** are underlined, accent coloured (`accent-strong` in own bubbles), open in a new tab with `rel="noopener noreferrer"`, and show the domain if the text is bare.
  - **Mentions**: `@name` in accent-strong on accent-soft. A mention of the child is announced as "הזכירו אותך".
  - **Quote**: a block with a 3px accent bar at inline-start that is a button. It **jumps to the original message**, loading older pages if needed, and flashes it. If the original can't be reached, it says "ההודעה המקורית לא זמינה".
  - **Media**: one item up to 280px wide. 2 to 4 items form a grid with 3px gaps, and more than 4 shows "+N" on the 4th. Tapping opens the viewer.
  - Reactions: pills that overlap the bubble's block-end edge by 8px.
- **Composer.** See §5.3.

## 4. Layout per screen and form factor

The prototype frames are referenced in brackets. Open `prototype.html?frame=<id>`.

### Child

- **Chat list** [`child-list-phone`]:
  - Header: logo mark, "השיחות שלי" (24/600), and the time pill (`נשארו 42 דק׳`, or `הזמן מושהה` with a pause icon when paused).
  - Search.
  - Rows.
  - The notice: "רק השיחות שההורה בחר מופיעות כאן. ההורה מקבל התראה כשמופיעות מילים מסוימות."
  - Footer: "My space" (flair avatar, name) and a lock button.
  - The time banner of today (a 2-line box) becomes the pill. The details live in My space.
- **Conversation** [`conversation-phone-menu`, `child-tablet-landscape`, `composer-tablet-portrait`]:
  - App bar 60px: back (compact only), avatar, title plus subtitle (members, or "online" for people), then search-in-chat, media gallery and more.
  - No second status strip. The mock-mode notice moves into the "more" menu and the sign-in screen.
  - Stream on `chat-bg` with an optional wallpaper (dots, petals, plain) at ≤ 14% accent.
  - Composer.
  - Unread divider at the first unread message ("4 הודעות חדשות"). The chat opens there, not at the bottom.
  - A "לסוף השיחה" pill with the new-message count appears when the reader is more than one screen away from the end.
- **Form factors:**
  - Phone: list and conversation are separate routes.
  - 600 to 1023px: two panes, with a 320px list at inline-start.
  - ≥ 1024px: a 360px list. The gallery and search results open in a 360px pane at inline-end above 1280px, and as a sheet or full screen below that.
  - Tablet portrait (820) uses the two-pane layout with a 320px list. When a chat is open with the keyboard up on a short viewport (< 700px high), the list collapses behind a back button.
- **Media gallery and viewer.**
  - Gallery: tabs for Media, Files and Links, in a grid of 3 (phone) to 5 columns, grouped by month.
  - Viewer: full screen with a black background, swipe or arrow keys to move between items, pinch or double-tap to zoom, a top bar with sender, date and close, and a bottom bar with reply, "show my parent" and download (only if the parent allows downloads).
  - Escape closes the viewer, and focus returns to the item.
- **My space** (sheet on phone, popover dialog on larger widths) holds:
  - Name.
  - Theme (mint, lilac, peach as three leaf swatches).
  - Light/dark/system.
  - Wallpaper.
  - Flair.
  - Effects switch.
  - Text size (100, 115, 130%).
  - The word-alert notice, repeated.
  - Lock.

### Parent

- **Home** [`parent-home-phone`, `parent-desktop`]:
  - Greeting (display) and a one-line status ("שני ילדים, הכול מחובר.").
  - **Children**: one card. Each row shows the child, their chat count and today's minutes with a meter that turns warning at ≥ 85%, and a chevron that opens the child detail. An add button sits in the section header.
  - **Alerts**: the latest 3, with "הכול" leading to the inbox.
  - **System**: WhatsApp connection, storage and updates. Each line links to Settings.
  - Navigation: on phone, a bottom tab bar (Home, Alerts with a count, Settings). At ≥ 1024px a 248px rail, the child list in the middle (360px) and the detail at inline-end.
- **Child detail** [`child-detail-phone`, `delete-child-phone`]: app bar (back, name, subtitle "5 שיחות, 48 דק׳ היום", and more), then tabs.
  - **Chats:**
    - Two sections, **Groups** and **Private chats**, each with a count. Every granted chat is a row with a switch: turning it off revokes access at once.
    - The Private chats section ends with "הוספה לפי מספר טלפון".
    - A sticky "בחירת שיחות" button opens the **chat picker**: a full-screen sheet with search, a segmented control for Groups and Private, and multi-select rows (checkbox, avatar, name, member count, and "כבר אצל תמר" when another child already has the chat). A sticky "הוספת 3 שיחות" button confirms.
    - Add by phone: a field with country code (default from the family locale), a preview of the resulting chat ("שיחה עם +972…"), then "הוספה".
  - **Time:**
    - Daily limit stepper (15-minute steps, or "ללא הגבלה").
    - Active days.
    - Time zone (required before the limit applies, as now).
    - Today's use with a 7-day bar chart.
    - "עוד זמן להיום" (+15, one-off), which confirms with a toast that has Undo.
  - **Account:**
    - Name, password reset.
    - **What others see**: read receipts, typing indicator and poll votes, each a switch with its consequence. All start on.
    - Word alerts: on/off, the word list as chips with add/remove, and "the child sees that alerts are on" (shown, not editable).
    - Danger zone: "מחיקת החשבון של תמר", which opens a dialog.
  - **Tablet:** sign-in link or QR for the tablet, signed-in devices with "sign out", lock timeout, and installation help (add to home screen).
- **Alerts inbox:**
  - Rows show the type icon (a bell for a word, an eye for "show my parent"), child, chat, a short excerpt with the matched word highlighted, and the time.
  - Opening a row shows the message with 5 messages of context, read-only.
  - Actions: "סימון כנקרא", and "מעבר לשיחה" (opens the parent's own WhatsApp, outside Yahad).
  - Filters: All, Words, Shown to me.
- **Settings:** account (name, password, sign out), WhatsApp connection (state, reconnect, disconnect behind a dialog), **storage** (a meter of used versus limit, a breakdown by media, files and database, and "ניקוי מדיה ישנה מ־90 יום" behind a dialog), updates, diagnostics, home network.
- **Sign-in** [`signin-phone`]: the leaf mark, "טוב שבאת." (display), one line, then name, password and a 52px primary button. The error appears under the password field. The footer explains password recovery through the parent. One form serves both roles. The first-run setup flow keeps its steps but uses these components.
- **App icon / manifest:**
  - `manifest.webmanifest` with `name` "יחד", `short_name` "יחד", `dir` "rtl", `lang` "he", `display` "standalone", and `theme_color` and `background_color` from `surface` and `paper` (light).
  - Icons: a 192px and a 512px PNG, plus a 512px maskable PNG. The leaf mark is white on mint accent, with the glyph inside the central 80% safe zone.
  - An SVG favicon, plus a 180px `apple-touch-icon`.

## 5. Interaction and focus rules

### 5.1 General

- Focus is visible everywhere: 3px accent outline with a 2px offset, or a ring inside clipped containers. Never `outline: none` without a replacement.
- Opening a sheet, dialog or popover moves focus into it, traps it and returns it to the trigger. Route changes move focus to the new `h1` or app-bar title.
- Escape closes the topmost layer. The browser back button closes sheets and viewers before it leaves a route.
- Targets are ≥ 44×44 (48 in the child's composer and sheets). Hit areas may extend past the visual (the remove ✕ on an attachment is 24px visually and 44px to touch).
- Every long-press has a visible alternative: a hover "⋯" button on bubbles with a pointer, the menu key or Shift+F10 on keyboards, and the row's more button.
- Live regions: new messages in the open chat are `polite` and only for the latest message. The timer warns at 2 and at 1 minute (existing copy). Toasts are `status`.

### 5.2 Conversation

- **Message menu:** long-press (touch), right-click, the "⋯" button or Shift+F10 opens it.
  - Contents: a reaction row (5 favourites plus "more" for the full picker), then Reply, Forward (where the connector forwards and the server allows it), Copy, **Show my parent**, Edit and Delete (own messages within the server's edit window only, with Delete last in danger).
  - Compact widths use a sheet. Wider ones use a popover clamped to the viewport (§3).
- **Reply:** swipe toward inline-end on touch, or Reply in the menu. A quote bar appears above the composer, and the input gets focus.
- **Jump:** a quote, a search result or a mention opens at that message, loading older pages if needed, then scrolls it to 40% of the viewport with a 1.6s warning ring and moves focus to it.
- **Search in chat:** the app bar turns into a search field with "3 מתוך 12" and up/down buttons. Matches are highlighted with `warning-soft`.
- **Unread divider:** placed at the first unread message when the chat opens. It stays until the chat is closed, and is not moved by new arrivals while the chat is open.
- **Forward (העברה):** a sheet titled "העברה לשיחה" lists the account's readable chats as list rows (avatar, name, "קבוצה" / "שיחה פרטית", "השיחה הזו" for the current one), with a search field above 8 chats. Its first line says the message goes out from the parent's account, marked as forwarded, and for a child that a short message with her name goes first. One tap forwards; the row shows a spinner, and a toast says "ההודעה הועברה אל {chat}". A received forwarded message carries a quiet "הועברה" line above its content.
- **Show my parent:** a sheet that reads "ההורה יראה את ההודעה הזו ו־5 ההודעות שלפניה. אף אחד אחר לא יודע." with the buttons "להראות להורה" and "ביטול". After sending, a toast says "נשלח להורה". This is never silent and never automatic.
- **Revocation:** when access to the open chat is revoked, the stream is replaced at once by an empty state ("השיחה הזו כבר לא זמינה כאן.") and the chat disappears from the list. Its draft is discarded, after a toast that offers "העתקת הטיוטה" for 10s.

### 5.3 Composer

Anatomy, starting at inline-start: emoji button, auto-growing text box (1 to 6 lines, then scroll), attach button, then a send or record button (48px, filled). Send replaces record as soon as there is text or an attachment.

Above the input, in this order: mention suggestions (popover, up to 5 rows, arrow keys and Enter, Escape closes), the reply quote, and the attachment tray (72px thumbnails, file chips with name and size, each removable).

- **Multi-file, paste and drop:**
  - The attach button picks several files at once.
  - Pasting an image adds it to the tray.
  - Dragging files over the conversation shows a drop zone ("שחררו כאן כדי לצרף") in accent-soft with a 2px dashed accent outline.
  - Over-size files are rejected in the tray with a reason ("גדול מ־16 MB").
  - A caption applies to the first item.
- **Drafts:** each chat keeps its draft on the device (text, reply target and attachments metadata; attachments themselves only for the session). The list shows `טיוטה:` and the hint row reads "הטיוטה נשמרת לשיחה הזו". Drafts survive the time curtain and lock, and are cleared on send or on revocation (see above).
- **Keys:** Enter sends and Shift+Enter adds a new line on keyboards. On touch, Enter adds a new line. Hints are shown only at ≥ 600px.
- **Uncertain send:** the existing protection stays. The bubble shows the warning state, and the composer does not repopulate. The two actions are "לבדוק שוב" (re-query) and "שליחה מחדש בכל זאת" (explicit).

### 5.4 Time and the curtain

- The curtain (full screen, `paper` at 100%, no blur) appears **only** when the time is used up, the user is idle, setup is needed, there are too many tabs, or the server is unavailable. Its copy stays as it is now.
- Time counts while the page is visible, online and within the idle window, whether or not it has focus. A plain blur changes nothing: no pause, no curtain, and access changes keep arriving.
- When the page is really hidden (`visibilityState` hidden or `pagehide`), time pauses and the content is concealed without the curtain. On return it stays concealed until a fresh lease and the chat permissions are confirmed; if that takes over 400ms, an info banner "בודקים את הזמן…" appears. No stale chat may show, and drafts survive.
- The pill shows "הזמן מושהה" with a pause icon whenever content is held.
- When less than 2 minutes remain, the pill turns warning and the existing live announcements play.

## 6. Copy guidance

- Hebrew first, with warm, plain verbs. Address the child in the plural or gender-neutral forms the app uses today ("אפשר", "לחצו"). Use the parent's name for the parent, never "המנהל".
- Buttons are a verb plus an object, and the result echoes the verb: "מחיקת החשבון" leads to "החשבון נמחק", and "הוספת 3 שיחות" leads to "נוספו 3 שיחות".
- Errors say what happened and what to do, with no apology and no blame ("השם או הסיסמה לא תואמים. אפשר לנסות שוב.").
- An empty state is an invitation: one sentence, plus one action or the name of the person who can act.
- Never write "WhatsApp" in the child's interface except where it is the truth the child needs (the sign-in footer, "השיחות עצמן נשארות ב־WhatsApp").
- Write numbers as digits. Units are short ("דק׳", "MB"). Dates come from `Intl.DateTimeFormat(lang)`.
- Don't join metadata with middle dots. Use separate lines, or a comma in running text.
- No all-caps labels and no decorative eyebrows above headings. A section title is a plain heading.
- Strings live in one catalogue per language, keyed by meaning (`chat.draftPrefix`), so that LTR languages are a data change.

## 7. Implementation packages

Each package builds against these tokens and components. "Done" means its acceptance checks pass in Chromium at 390×844, 820×1180, 1180×820 and 1280×800, in light and dark, and in all three themes on child screens.

**Shared foundation (whoever lands first):**
- `web/tokens.css` generated from `docs/design/tokens.json`, the scale tokens, Rubik with its OFL file, and the primitives in §3.
- Acceptance:
  - `contrast.mjs` passes.
  - `grep -E "(margin|padding|border)-(left|right)|[^-](left|right):|text-align:\s*(left|right)" web/*.css` is empty.
  - Hex values appear in token files only.
  - No `font-size` below 13px.

**Auth** (sign-in, first-run setup, lock):
- Build: §4 Sign-in, plus the manifest and icons, plus scheme detection before first paint (no white flash in dark).
- Acceptance:
  - The error is announced and linked to the field.
  - The password toggle is keyboard reachable.
  - The installed app opens standalone with the leaf icon.
  - The Lighthouse PWA installability check passes.
  - No request leaves the origin.

**Chat list / shell**:
- Build: the list pane, two-pane layout and breakpoints, search, the time pill, the notice, My space, dark/system scheme, and the time-format rules.
- Acceptance:
  - Rows ≥ 72px.
  - Group and person avatars are distinct in shape.
  - Drafts are shown.
  - Times older than today show a weekday or date.
  - A list of 500 chats scrolls at 60fps on a 4× CPU throttle (virtualised).
  - The emoji picker passes contrast in dark mode (≥ 4.5:1 text, ≥ 3:1 controls).

**Conversation**:
- Build: the bubble and its states, leaf radii, own bubbles at inline-end, day separators, unread divider, the jump-to-end pill, quote jump, search in chat, links, mentions, media grid, gallery and viewer, the message menu (sheet or popover), show my parent, and revocation handling.
- Acceptance:
  - The menu is fully inside the viewport for a message at every corner at all four sizes.
  - A quote jump loads older pages and focuses the target.
  - The viewer works with keyboard only.
  - Links have `rel=noopener noreferrer`.
  - Revocation empties the open chat within one event.
  - The LTR build mirrors with no CSS changes.

**Composer**:
- Build: §5.3 in full, plus the existing voice recording and the emoji and sticker picker restyled with tokens.
- Acceptance:
  - Pasting 2 images and dropping 1 PDF yields 3 tray items, each removable by keyboard.
  - Switching chats keeps each chat's draft.
  - An uncertain send never re-sends without the explicit button.
  - The composer never covers the last message when the on-screen keyboard opens (`visualViewport`).
  - All targets ≥ 44px.

**Parent**:
- Build: home, rail or tab bar, child detail with its four tabs, the chat picker with Groups and Private and add-by-phone, delete-one-child, the alerts inbox, word-alert settings, the what-others-see switches, storage, and settings.
- Acceptance:
  - From Home, granting a chat takes ≤ 3 taps plus the selection, with no page longer than 2 viewports on a phone.
  - Every destructive action uses the dialog pattern (no `confirm()`).
  - Switches roll back on failure with an inline error.
  - Dark mode covers every parent screen.
  - The tab state survives reload.

**Usage** (time and curtain):
- Build: §5.4 (pill states, curtain reasons, no curtain on blur, check banner) and the Time tab.
- Acceptance:
  - Blurring the window never covers content, and a visible unfocused window keeps counting and receives revocations.
  - A hidden page pauses and conceals; on return nothing shows before verification, and a chat revoked while hidden never reappears.
  - A used-up budget covers within 1s and pauses media.
  - Drafts survive the curtain.
  - Announcements fire at 2 and 1 minutes only.
  - With reduced motion, the curtain fades in ≤ 120ms.

## 8. Files

- `docs/design/tokens.json`: the colour tokens (source).
- `docs/design/tools/contrast.mjs`: the WCAG check, with `--markdown` for the table above.
- `docs/design/tools/build-prototype.mjs`: writes tokens and the embedded font into the prototype (`node docs/design/tools/build-prototype.mjs <path to @fontsource-variable/rubik>`).
- `docs/design/prototype.html`: the self-contained prototype. Use the gallery with its scheme, theme and direction switches, or `?frame=<id>&scheme=dark&theme=lilac&dir=ltr` for a single frame at 1:1. The frames are `signin-phone`, `child-list-phone`, `conversation-phone-menu`, `child-tablet-landscape`, `composer-tablet-portrait`, `parent-home-phone`, `child-detail-phone`, `delete-child-phone` and `parent-desktop`.
