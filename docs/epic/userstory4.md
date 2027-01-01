# User Story 4: Dual Theme System (Futuristic Dark & Editorial Light)

## Use Case
As a user who keeps Job Tracker open all day, I want to switch between a futuristic neon-blue dark theme and an editorial milk-and-yellow light theme, and have my choice remembered, so the app stays comfortable in any lighting without a build step, a dependency, or any network call.

## Stack
- Static assets only: `public/index.html`, `public/styles.css`, `public/app.js`
- CSS custom properties on `:root[data-theme="dark"]` and `:root[data-theme="light"]`
- `localStorage` key `appTracker.theme` (values `dark` | `light`)
- No server change: `/api/meta` and every other endpoint stay as they are.

## Intended Architecture
- **Shared tokens** stay in `:root` and carry no colour: `--font`, `--space-1`, `--space-2`, `--space-3`, `--space-4`, `--space-6`, `--radius`.
- **Every colour is a token in one of the two `:root[data-theme="…"]` blocks.** The v1 `@media (prefers-color-scheme: dark)` block is deleted: the operating system no longer decides the theme, the app does.
- **Token contract.** `--bg`, `--panel`, `--text`, `--muted`, `--border`, `--accent`, `--accent-hover`, `--on-accent`, `--danger`, `--link`, `--focus-ring`, `--glow`, `--bg-image`, `--board`, `--board-bg`, and the ten `--stage-*` / `--stage-*-bg` badges of v1:

| Token | Dark (default) | Light |
|---|---|---|
| `--bg` | `#05070d` | `#f7f3e8` |
| `--panel` | `#0a0f1c` | `#efe9d8` |
| `--text` | `#dbe7f5` | `#1d1c18` |
| `--muted` | `#8fa6c0` | `#5a564b` |
| `--border` | `#1b2b45` | `#d9d1bb` |
| `--accent` | `#00d4ff` | `#facc15` |
| `--accent-hover` | `#38bdf8` | `#eab308` |
| `--on-accent` | `#05070d` | `#1d1c18` |
| `--danger` | `#ff7a7a` | `#b42318` |
| `--link` | `#38bdf8` | `#7c5c00` |
| `--focus-ring` | `#00d4ff` | `#1d1c18` |
| `--glow` | `0 0 0 1px rgba(0, 212, 255, 0.45), 0 0 12px rgba(0, 212, 255, 0.28)` | `0 0 0 1px rgba(29, 28, 24, 0.35), 0 0 0 4px rgba(250, 204, 21, 0.55)` |
| `--bg-image` | `radial-gradient(1100px 520px at 15% -10%, rgba(0, 212, 255, 0.07), transparent 62%)` | `linear-gradient(180deg, #f9f5ea 0%, #f2ecda 100%)` |
| `--board` / `--board-bg` | `#c9b6ff` / `#1a1433` | `#5b21b6` / `#ece4fb` |

- **Stage badge tokens** keep the ten v1 names, re-tuned for the two palettes (`colour / background`):

| Stage | Dark | Light |
|---|---|---|
| saved | `#9fb3c8` / `#131d2f` | `#57606a` / `#e6dfcc` |
| applied | `#38bdf8` / `#0b2137` | `#1d4ed8` / `#e3ecfd` |
| interviewing | `#fbbf24` / `#2b2109` | `#9a4607` / `#fdf1de` |
| offer | `#34d399` / `#05271d` | `#0d5f2f` / `#e4f5e9` |
| rejected | `#ff7a7a` / `#2c1116` | `#b42318` / `#fdeceb` |

- **Measured contrast.** Every text-on-surface pairing above is at least 4.8:1 (WCAG AA needs 4.5:1): dark `--text` on `--bg` 16.1:1 and on `--panel` 15.3:1; dark `--on-accent` on `--accent` 11.4:1; light `--text` on `--bg` 15.4:1; light `--link` on `--panel` 5.1:1; the weakest badge pair is light `--stage-saved` on `--stage-saved-bg` at 4.8:1.
- **`--link` exists because `--accent` is a fill in the light theme.** Yellow `#facc15` is unreadable as text on milk, so links and `.external-link` take `--link`, while `--accent` stays a fill (primary button, active row marker) and `--focus-ring` + `--glow` serve focus and active controls.
- **`body`** uses `background-color: var(--bg)` plus `background-image: var(--bg-image)`; no other rule is theme-conditional.
- **Pre-paint script.** A small inline `<script>` inside `<head>`, before the `<link rel="stylesheet">`, reads `appTracker.theme` from `localStorage`, accepts only `light` or `dark`, and sets `document.documentElement.dataset.theme`. `<html>` ships with the attribute `data-theme="dark"`, so a missing key, a corrupt value or a throwing `localStorage` still paints the dark theme — there is no unstyled or wrong-theme frame.
- **The server sends no CSP** (`src/server.js` sets only `X-Content-Type-Options: nosniff`), so the inline script needs no header change and no nonce.
- **Toggle.** One header button after `#last-import`: `<button type="button" id="theme-toggle" class="button theme-toggle" aria-pressed="false">Light mode</button>`. The label is fixed; `aria-pressed="true"` means the light theme is on. It is a real `<button>`, so Tab focus, Enter and Space work natively and `:focus-visible` shows `--focus-ring` plus `--glow`.
- **`public/app.js`** gains `state.theme`, `applyTheme(theme)` — sets `documentElement.dataset.theme`, writes `localStorage` inside a `try/catch` so a blocked storage never breaks the toggle, then re-renders the header — and a click handler on the toggle. `renderHeader()` keeps `aria-pressed` in step with `state.theme`, so a re-render never desyncs the button.
- **No profile sync.** There is no `user_profile` endpoint in this baseline (User Story 2 adds it later), so `localStorage` is the single source of truth; User Story 2 may mirror the value server-side but must not make the toggle depend on it.

## Intended Use Case
1. User opens the app: dark theme, neon accents, `<html data-theme="dark">`.
2. User clicks **Light mode**: the whole UI turns milk/beige with yellow accents, `aria-pressed="true"`, `localStorage["appTracker.theme"] === "light"`.
3. User reloads: the first painted frame is already light — no dark flash.
4. User clears the key and reloads: the app falls back to dark.

## Constraints
- No npm package, no CSS/JS/font CDN, no build step, no downloaded image or font; `public/` still holds exactly `index.html`, `app.js`, `styles.css`.
- The theme is a client-side concern only: no API call, no database column, no change to `/api/meta`.
- The only new user-facing string is the button label `Light mode`; docs/03 §6 still governs every other string.
- `localStorage` access is always guarded: a `SecurityError` or a full quota must leave the toggle working and the app in dark.
- v1 selectors and DOM ids are unchanged (`.badge-saved`, `#jobs-list`, `#detail-pane`, …); only colours move behind tokens.
- No `prefers-color-scheme` query remains; the two attribute blocks are the only colour definitions in `styles.css`.

## Best Case Scenario
The user flips **Light mode** mid-review, every surface, input, badge, banner and focus ring stays readable, the choice survives a reload with no flash of the other theme, and an offline user with `localStorage` disabled still gets a fully themed dark app.

## Suggested Tests
1. `tests/theme.test.js` (new):
   - `public/index.html` sets `data-theme` on `<html>`, and the inline theme script appears before the stylesheet link.
   - `public/styles.css` defines `:root[data-theme="dark"]` and `:root[data-theme="light"]`, carries `--bg`, `--panel`, `--text`, `--accent`, `--link`, `--focus-ring`, `--glow`, `--board`, `--board-bg` in both blocks, and contains no `prefers-color-scheme`.
   - `public/app.js` references the storage key `appTracker.theme`, calls `setAttribute('aria-pressed', …)` for the toggle and uses `dataset.theme`.
2. `tests/jobsApi.test.js` (extended): the `/styles.css` palette assertion matches the new tokens (`--accent: #00d4ff`, `--accent: #facc15`) instead of the v1 `#2563eb`, and `GET /` still serves the module script tag.
