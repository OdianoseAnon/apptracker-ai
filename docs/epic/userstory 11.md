# User Story 11: Business-Casual Light Theme

## Use Case
As someone reading a dense spreadsheet of jobs in daylight or a shared workspace, I want the light theme to be
crisp, cool and office-appropriate — white panels, slate text, a corporate slate-blue accent — instead of the
cream-and-yellow editorial palette, so a 20-column table stays legible for an hour without glare.

## Stack
- `public/styles.css` only: the `:root[data-theme="light"]` block (and the `--stage-*`, `--board*` tokens inside
  it). No JavaScript, no HTML, no server file.
- `tests/theme.test.js`: the light-palette assertions and a new contrast test
- `node --test`

## What Already Exists (do not rebuild it)
- The dual theme system of User Story 4: `:root[data-theme="dark"]` and `:root[data-theme="light"]` blocks of
  custom properties, the `#theme-toggle` button (`Light mode`, `aria-pressed`), the pre-paint inline script and
  the `appTracker.theme` localStorage key. `tests/theme.test.js` asserts all of it, plus the dark palette values.
- The light palette today: `--bg: #f7f3e8`, `--panel: #efe9d8`, `--text: #1d1c18`, `--accent: #facc15`,
  `--accent-hover: #eab308`, `--on-accent: #1d1c18`, `--border: #d9d1bb`, `--muted: #5a564b`, `--danger: #b42318`,
  `--link: #7c5c00`, `--focus-ring: #1d1c18`, `--glow`, `--bg-image`, `--board`, `--board-bg`, and the five
  `--stage-*` / `--stage-*-bg` pairs.
- `docs/03-ui-and-workflow-spec.md` documents the v1 dark UI only and is not edited by this story.

## Intended Architecture

### The one change: the `:root[data-theme="light"]` block
Replace the light block with exactly this — same token names, same order, no token added or removed, no rule
outside the block touched:

```css
/* Light mode: business-casual office palette — crisp white surfaces, slate ink, slate-blue accent. */
:root[data-theme="light"] {
  --bg: #f6f8fb;
  --panel: #ffffff;
  --text: #0f172a;
  --muted: #475569;
  --border: #d8e0ea;
  --accent: #1d4ed8;
  --accent-hover: #1e40af;
  --on-accent: #ffffff;
  --danger: #b91c1c;
  --link: #1d4ed8;
  --focus-ring: #1d4ed8;
  --glow: 0 0 0 1px rgba(29, 78, 216, 0.45), 0 0 0 4px rgba(29, 78, 216, 0.16);
  --bg-image: linear-gradient(180deg, #ffffff 0%, #eef2f7 100%);

  --board: #4338ca;
  --board-bg: #e8eafc;

  --stage-saved: #475569;
  --stage-saved-bg: #eef2f7;
  --stage-applied: #1d4ed8;
  --stage-applied-bg: #e6edff;
  --stage-interviewing: #9a3412;
  --stage-interviewing-bg: #fdf1de;
  --stage-offer: #0f766e;
  --stage-offer-bg: #e0f5f1;
  --stage-rejected: #b91c1c;
  --stage-rejected-bg: #fdeaea;
}
```

### Why these values
Contrast ratios below are WCAG 2.1 relative-luminance ratios, computed in `tests/theme.test.js` (see the test
section). Body-text pairs clear 4.5:1 with room; nothing here is a borderline 4.6.

| pair | ratio |
| --- | --- |
| `--text` on `--panel` (`#0f172a` on `#ffffff`) | 17.85 |
| `--text` on `--bg` (`#0f172a` on `#f6f8fb`) | 16.78 |
| `--muted` on `--panel` (`#475569` on `#ffffff`) | 7.58 |
| `--muted` on `--bg` (`#475569` on `#f6f8fb`) | 7.12 |
| `--on-accent` on `--accent` (`#ffffff` on `#1d4ed8`) | 6.70 |
| `--on-accent` on `--accent-hover` (`#ffffff` on `#1e40af`) | 8.72 |
| `--accent` on `--panel` (`#1d4ed8` on `#ffffff`) | 6.70 |
| `--danger` on `--panel` (`#b91c1c` on `#ffffff`) | 6.47 |
| `--board` on `--board-bg` (`#4338ca` on `#e8eafc`) | 6.63 |
| `--stage-saved` on its background | 6.74 |
| `--stage-applied` on its background | 5.72 |
| `--stage-interviewing` on its background | 6.55 |
| `--stage-offer` on its background | 4.82 |
| `--stage-rejected` on its background | 5.59 |

- `--border` (`#d8e0ea` on white, 1.33) is a 1px separator, never text; a border is decorative and the ≥ 4.5
  rule applies to text, badges and controls only.
- `--focus-ring` is the accent itself and `--glow` is the same blue at 45 % / 16 % alpha, which is what
  `:focus-visible { outline: 2px solid var(--focus-ring); box-shadow: var(--glow) }` already consumes.
- `--bg-image` is a near-white vertical wash so the canvas is `#ffffff` at the top and `#eef2f7` at the bottom;
  it stays a token so the dark gradient is untouched.
- `--stage-offer` is teal (`#0f766e`) rather than green so the palette reads as corporate, and it is the one
  stage colour that is cooler than the dark theme's.

### What is not touched
- The dark block, the shared `:root` block, every selector below them, the stage and board badge rules, the
  layout, and the `:focus-visible` rule. Dark mode stays the default `<html data-theme="dark">`.
- `public/index.html` (the toggle button and its label `Light mode` are asserted verbatim by
  `tests/theme.test.js`), `public/app.js`, and `public/` stays exactly three files.
- No `prefers-color-scheme` query is introduced: `tests/theme.test.js` asserts the string never appears.

## Intended Use Case
1. User clicks `Light mode`: the canvas turns `#f6f8fb`, cards and the table turn `#ffffff`, borders are the
   light slate `#d8e0ea`, headings and cells are `#0f172a`, secondary text is `#475569`, and the primary button
   is slate blue with white text.
2. The stage pills read as office badges: grey `Saved`, blue `Applied`, amber-brown `Interviewing`, teal
   `Offer`, red `Rejected`; the board badge is indigo.
3. User clicks `Light mode` again: dark mode is exactly what it was before, pixel for pixel.
4. User reloads: the chosen theme is painted before the stylesheet loads, as in User Story 4.

## Constraints
- Only the `:root[data-theme="light"]` block changes in `public/styles.css`; dark values stay byte-for-byte.
- All 15 tokens of `THEME_TOKENS` in `tests/theme.test.js` and the five stage pairs stay defined in the light
  block, with the same names.
- Body text, muted text, badge text and button text clear 4.5:1 against what they sit on (ratios in the table
  above); a border is exempt.
- No `prefers-color-scheme`, no JavaScript, no new file in `public/`, no new dependency.
- The `Light mode` / `Dark mode` button copy and the `appTracker.theme` key are unchanged.

## Best Case Scenario
A 14-column table in light mode reads like a well-printed spreadsheet: white rows, hairline slate rules, tabular
figures, blue links, badges with 4.5:1 or better text, and no yellow anywhere; switching back to dark restores
the obsidian theme exactly.

## Suggested Tests
1. `tests/theme.test.js` (updated): the `assert.match(LIGHT, …)` assertions for the old palette
   (`--bg: #f7f3e8`, `--panel: #efe9d8`, `--text: #1d1c18`, `--accent: #facc15`, `--accent-hover: #eab308`,
   `--on-accent: #1d1c18`) become the new values (`#f6f8fb`, `#ffffff`, `#0f172a`, `#1d4ed8`, `#1e40af`,
   `#ffffff`). The dark-palette assertions and every other test in the file stay as they are.
2. `tests/theme.test.js` (added): a `contrastRatio(hex, hex)` helper (WCAG relative luminance, ~12 lines, no
   dependency) that reads the token values **out of the light block** and asserts ≥ 4.5 for `--text` and
   `--muted` on both `--panel` and `--bg`, `--on-accent` on `--accent` and on `--accent-hover`, `--board` on
   `--board-bg`, and each `--stage-*` on its `--stage-*-bg`. Read the values from the block, never hard-code
   them, so the test bites on a future regression (e.g. a pale `--muted` like `#94a3b8` on white is 2.56 and
   must fail). Note that the old cream palette also cleared 4.5 — this test guards the rule from here on; it
   is not what distinguishes old from new.
3. `npm test`: green, with the `public/` file-list assertion of `tests/theme.test.js` still passing (the folder
   still holds exactly `index.html`, `styles.css` and `app.js`).

## Gate Impact
No schema change, no new source file, no new test file. This story is the one Phase 2 story that edits an
assertion inside `tests/theme.test.js`; every other story treats that file as frozen. `docs/03` and `docs/04`
are not edited.
