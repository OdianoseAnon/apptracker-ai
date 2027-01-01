# 03 — UI and Workflow Spec (Job Tracker v1)

**Status:** Source of truth for *screens, copy, and interaction*. Every string in §6 is exact.
**Related:** scope in `01`, API and schema in `02`, deferred ideas in `04`.

---

## 1. Shape of the app

One page, two panes, no routing, no modals except `window.confirm`. Three files in `public/`:
`index.html` (structure only), `styles.css` (all styling), `app.js` (all behaviour, one ES module, no imports
besides itself). No framework, no build step, no external assets, no inline event handlers.

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│  Job Tracker        [+ Add job]   [Import from Brave]       last import: 4 new · 12:04   │  header
├───────────────────────────────┬──────────────────────────────────────────────────────────┤
│  [ Search jobs…            ]  │                                                            │
│  Stage [All ▾]  Sort [Updated ▾]│   Job title (editable)                                  │
│                               │                                                            │
│  ┌──────────────────────────┐ │   Company  [                 ]     Stage  [ Saved ▾ ]      │
│  │▌Careers | Growwise        │ │   URL      [                 ]     Applied on [      ]    │
│  │ growwisemedia.com  [Saved]│ │   Next action [          ]     Location [            ]   │
│  │ updated 2 min ago         │ │   Salary   [                 ]                            │
│  └──────────────────────────┘ │   Notes    [                                          ]    │
│  ┌──────────────────────────┐ │            [                                          ]    │
│  │  …                        │ │   [ Save ]  [ Delete ]        Saved 12:04                 │
│  └──────────────────────────┘ │                                                            │
│                               │                                                            │
└───────────────────────────────┴──────────────────────────────────────────────────────────┘
        list pane (min 320px)                     detail pane (flexible)
```

- Page title: `Job Tracker`. `lang="en"`. `<meta name="viewport" content="width=device-width, initial-scale=1">`.
- Two panes side by side at viewport width ≥ 900px; below 900px the detail pane stacks **above** the list and
  is collapsed when no job is selected. No other responsive behaviour.
- The layout is plain CSS grid/flex. No drag-and-drop, no icons beyond text glyphs (`▾`, `▌`, `×`), no emoji.
- State lives in one module-level object in `app.js`: `{ meta, jobs, selectedId, mode: 'none'|'view'|'new'|'edit',
  filters: { stage, q, sort }, lastImport, banner }`. Render functions read state and rebuild the affected
  DOM sections; there is no virtual DOM and no `innerHTML` with API data.

## 2. Data loading and refresh rules

| Moment | Request |
|---|---|
| Page load | `GET /api/meta`, then `GET /api/jobs` (+ current filters) |
| Filter/search/sort change | `GET /api/jobs?...` (search debounced 250 ms) |
| Row click | `GET /api/jobs/:id` (job + events) |
| Select first row | On first load only, if the list is non-empty: select row 1 automatically |
| Save (edit) | `PATCH /api/jobs/:id` → then `GET /api/jobs` + detail refresh |
| Save (new) | `POST /api/jobs` → select the created job, then `GET /api/jobs` |
| Stage change | `PATCH /api/jobs/:id { stage }` immediately on change (no Save click) |
| Delete | `DELETE /api/jobs/:id` → clear selection, `GET /api/jobs` |
| Import | `POST /api/imports/brave` → `GET /api/jobs`, `GET /api/imports?limit=1` |

- Only one mutation request per control is in flight at a time; the triggering button is `disabled` and
  shows its progress label (§6.4) until the response settles.
- After a mutation, the list re-renders from the server response. Keep the selected job selected if it still
  exists and still matches the filters.
- No polling, no WebSockets, no `localStorage`, no `sessionStorage`, no cookies.
- `updated X` in a row is a relative time from `updatedAt` against the browser clock: `<1 min` → `just now`,
  `<60 min` → `N min ago`, `<24 h` → `N h ago`, else `YYYY-MM-DD`.

## 3. Header and controls

Left to right: `<h1>Job Tracker</h1>`, button **+ Add job**, button **Import from Brave**, and right-aligned
the last-import line (hidden when `GET /api/imports` returns no runs).

- **+ Add job** → `mode = 'new'`: detail pane opens with empty fields, focus on the title input, stage select
  set to `Saved`. Clicking it again while `mode === 'new'` is a no-op.
- **Import from Brave** → the flow in §8.3. Disabled while an import is running. Unsaved edits in the detail
  pane are not flushed or discarded by an import (the import never touches existing jobs).
- Last-import line: `last import: N new · HH:MM` (24-hour local time from `startedAt`); when the last run
  failed it reads `last import failed · HH:MM` and is styled as an error.

## 4. List pane

- Filter bar at the top of the pane: search `<input type="search" placeholder="Search jobs…">` with an
  accessible label; `Stage` `<select>` (options `All`, then the five stages in order); `Sort` `<select>`
  (Updated, Newest, Next action, Title → `updated_desc`, `created_desc`, `next_action_asc`, `title_asc`).
- Rows are `<li>` items in a `<ul>`. Clicking a row (or Enter/Space while focused) selects it and loads the
  detail pane. The selected row has `aria-current="true"` and a visible left bar (CSS, not a text glyph).
- Row content — line 1: title; line 2: company, or the URL host when company is empty, or `No company`, plus
  the stage badge; line 3: `updated <relative>` and, when `nextActionOn` is set, `next: YYYY-MM-DD` (with the
  overdue styling of §7.4).
- Tooltips: the full URL on the title line; nothing else.
- `Notes` is never shown in a row. Rows render in the order the API returned; the client never re-sorts.

## 5. Detail pane

| Mode | When | Pane content |
|---|---|---|
| `none` | Nothing selected, list empty, no filters | empty-state block (§6.7) |
| `none`, filtered | Nothing selected but filters are active | `Select a job from the list.` |
| `view` | A job is selected | read-only summary, **Edit** button |
| `edit` | After **Edit** | the form, **Save** + **Cancel** |
| `new` | After **+ Add job** | the same form, empty, **Save** + **Cancel** |

In `view` mode fields are plain text, so a stray click cannot change data; **Edit** is the only way into
`edit`. The **Stage** select is the one exception: it is live in `view` mode too and saves immediately.

Form fields, in this order, each with a visible `<label for>`:

| Field | Control | Notes |
|---|---|---|
| Title | `<input type="text" maxlength="200">` | Required. On failure: inline `Title is required.` below the field, focus returns to it |
| Company | `<input type="text" maxlength="200">` | Free text |
| URL | `<input type="url" maxlength="2000">` | In `view` mode rendered as a link `Open ↗` (`target="_blank"`, `rel="noopener noreferrer"`) |
| Stage | `<select>` of the five stages | Changing it saves immediately with `PATCH { stage }` (no Save click); the select then shows the server's value |
| Applied on | `<input type="date">` | Empty = `null` |
| Next action | `<input type="date">` | Empty = `null`; overdue hint per §7.4 |
| Location | `<input type="text" maxlength="200">` | Free text |
| Salary | `<input type="text" maxlength="100">` | Free text, no parsing, no currency logic |
| Notes | `<textarea rows="6" maxlength="5000">` | Free text; no Markdown, no formatting |

- `view` mode also shows `Source` (`brave_bookmarks` / `manual`), `Bookmarked <date>` when `bookmarkedAt` is
  set, and `History`: the `toStage` labels from `events`, oldest → newest, joined with ` → `
  (`Saved → Applied → Interviewing`). No timestamps in the history line.
- **Save** (`edit`/`new`) is disabled while a request is in flight or when nothing differs from the loaded
  values. On success: mode → `view`, the pane re-renders from the server response, status line shows
  `Saved HH:MM`. On failure: stay in the current mode, keep the typed values, show the banner (§6.5).
- **Cancel** discards local edits and returns to `view` (or to `none` when `mode === 'new'`).
- A failed stage change shows the banner and reverts the select to the server's value.

## 6. Exact copy

These strings are contractual — use them verbatim. `{…}` marks an interpolated value. Do not invent new
user-facing wording without updating this file first.

### 6.1 Header
- Title: `Job Tracker`
- Buttons: `+ Add job`, `Import from Brave`
- Last import: `last import: {inserted} new · {HH:MM}` or `last import failed · {HH:MM}`

### 6.2 List
- Search placeholder: `Search jobs…`
- Filter labels: `Stage`, `Sort`
- Stage filter first option: `All`
- Sort option labels: `Updated`, `Newest`, `Next action`, `Title`
- Row fallback company: `No company`
- Row time: `just now`, `{n} min ago`, `{n} h ago`, `{YYYY-MM-DD}`
- Row next action: `next: {YYYY-MM-DD}`

### 6.3 Detail
- Buttons: `Edit`, `Save`, `Cancel`, `Delete`, `Open ↗`
- Read-only labels: `Source`, `Bookmarked`, `History`
- Source values: `brave_bookmarks`, `manual`
- Field labels: `Title`, `Company`, `URL`, `Stage`, `Applied on`, `Next action`, `Location`, `Salary`, `Notes`
- Save confirmation: `Saved {HH:MM}`
- Inline title error: `Title is required.`
- Idle pane with filters: `Select a job from the list.`

### 6.4 Busy labels
- `Importing…`, `Saving…`, `Deleting…`

### 6.5 Banners (one at a time, top of page, `role="status"`, dismissible with `×`)
- Import success: `Imported {inserted} new jobs from {found} bookmarks ({skipped} skipped).`
- Import success, nothing new: `No new jobs. {found} bookmarks checked, all already tracked.`
- Import failure: `Import failed: {server message}`
- Generic API failure: `Something went wrong: {server message}`
- Validation failure: `{server message}` (server messages are already human-readable)
- Loading: `Loading…`

### 6.6 Confirm dialog (`window.confirm`)
- Text: `Delete "{title}"? This cannot be undone.`

### 6.7 Empty states
- No jobs at all: heading `No jobs yet`, body `Import from your Brave 'jobs' bookmark folder, or add a job
  manually.`
- Filters active, nothing matched: heading `No matches`, body `Try a different search or clear the filters.`

## 7. Visual tokens and states

### 7.1 Tokens (`styles.css`, `:root` custom properties)
- Font: `system-ui, "Segoe UI", sans-serif`; base size 15px; line-height 1.45.
- Spacing scale: 4 / 8 / 12 / 16 / 24 px only. Radius 6px. One-pixel borders.
- Colours (light): `--bg #ffffff`, `--panel #f7f8fa`, `--text #1c1f23`, `--muted #5b6470`,
  `--border #d8dde3`, `--accent #2563eb`, `--danger #b42318`.
- Colours (dark, via `@media (prefers-color-scheme: dark)`): `--bg #14171a`, `--panel #1c2024`,
  `--text #e8eaed`, `--muted #9aa4b2`, `--border #2c3238`, `--accent #7aa2ff`, `--danger #ff8a80`.
- Text contrast of at least 4.5:1 for all text, including badge text.
- No animations beyond a 120ms background transition on hover. Focus ring: 2px `--accent`, offset 2px, never
  removed.

### 7.2 Stage badge colours

| Stage | Token | Light tint |
|---|---|---|
| `saved` | `--stage-saved` | neutral grey |
| `applied` | `--stage-applied` | blue |
| `interviewing` | `--stage-interviewing` | amber |
| `offer` | `--stage-offer` | green |
| `rejected` | `--stage-rejected` | red |

The badge always shows text (the label), never colour alone.

### 7.3 Interface states
- **Loading**: list shows `Loading…`; the filter bar stays visible and enabled.
- **Empty (no jobs)**: §6.7 block replaces the list **and** the detail pane shows the same block.
- **Empty (filtered)**: §6.7 "No matches" block replaces the list; the detail pane shows
  `Select a job from the list.` if a previously selected job is filtered out.
- **Error**: the banner (§6.5) appears; the previously rendered content stays on screen (never blanked).
- **Busy**: only the triggering button changes to its busy label and becomes `disabled`; the rest of the UI
  stays usable, except during an import, when **+ Add job** and the filter bar stay enabled and only
  **Import from Brave** is disabled.

### 7.4 Overdue
- A job is overdue exactly when `nextActionOn` is set, `nextActionOn < todayLocalDate()`, and
  `stage` is neither `offer` nor `rejected` (same rule as `01` US-07.2; the client computes it with local
  date parts, never `toISOString()`).
- Overdue indication: in the row the `next: YYYY-MM-DD` text gets `--danger` colour and a `title` of
  `Next action is overdue`; in the detail pane the Next action label gets the class `overdue` and the hint text
  `Overdue since {YYYY-MM-DD}` appears under the date input.
- No icon, no colour-only signal, no sorting change.

## 8. Workflow

### 8.1 Stage model

| Order | Stage | Label | Meaning for the user |
|---|---|---|---|
| 1 | `saved` | Saved | Bookmarked or added; not applied yet. Default for imports and new jobs. |
| 2 | `applied` | Applied | Application submitted. `appliedOn` is set automatically the first time. |
| 3 | `interviewing` | Interviewing | Any interview, screen, or take-home in progress. |
| 4 | `offer` | Offer | Offer received. |
| 5 | `rejected` | Rejected | Rejected or declined. |

`rejected` and `offer` are terminal for the overdue rule only; they are not locked and can still be changed.

### 8.2 Transition rules
- Any stage → any other stage is allowed, from the detail pane's Stage select.
- Each real change writes a `stage_events` row and refreshes `updatedAt`; re-selecting the current stage does
  nothing (no request, no event).
- Entering `applied` with an empty `appliedOn` fills it with today's local date; entering it again or later
  never overwrites an existing value. The user can still edit `appliedOn` by hand in `edit` mode.
- The UI never guesses a stage from notes or dates; only the user changes stages.

### 8.3 Import flow (the only multi-step flow in v1)
1. User clicks **Import from Brave**; button → `Importing…`, disabled.
2. `POST /api/imports/brave`.
3. On `200`: banner per §6.5 (two variants), `GET /api/jobs` with the active filters, `GET /api/imports?limit=1`
   to refresh the header line. Newly imported jobs appear in the list according to the current filters/sort
   (the import does not change the filters, does not clear the selection, and does not open a job).
4. On `422`: banner `Import failed: {server message}`; list and selection unchanged; header line shows the
   failure timestamp.
5. Button returns to `Import from Brave`, enabled. No automatic retry, no progress bar, no dry-run preview.

### 8.4 The daily loop this supports
1. Browse jobs in Brave, bookmark into `jobs` → click **Import from Brave**.
2. Triage new `Saved` jobs: fill company if the guess is wrong, read the posting via `Open ↗`, delete the ones
   that are not a fit.
3. Apply → set Stage to `Applied` (date fills itself) → set **Next action** to the follow-up date → add notes.
4. When something happens, move the Stage and set the next date. Overdue rows show in red.
5. Optionally add a job found outside Brave via **+ Add job**.

### 8.5 Error paths (all of them)
| Event | UI behaviour |
|---|---|
| Import: file missing / unreadable / folder missing | Banner with the server message; nothing else changes |
| Save: validation (blank title, bad date, bad url, duplicate url) | Banner with the message; `Title is required.` inline if the title is the cause |
| Stage change fails | Banner; select reverts |
| Delete fails | Banner; row and selection stay |
| List/filter request fails | Banner; previous list stays |
| Server unreachable (`fetch` rejects) | Banner `Something went wrong: cannot reach the local server` |

## 9. Accessibility and keyboard

- Semantic landmarks: `<header>`, `<main>`, two `<section>`s with `aria-label="Jobs"` / `aria-label="Job details"`.
- Every control has a label (`<label for>`, or `aria-label` for the search field). Buttons are real
  `<button type="button">` elements; the only links are `Open ↗`.
- Banners: `role="status"`; errors also get `role="alert"`.
- Row list: `<ul role="list">` with `<li>`; each row's clickable element is a `<button>` filling the row, so
  Tab and Enter work natively. `aria-current="true"` marks the selected row.
- Keyboard: Tab order is header → filter bar → list → detail form. `Enter` in a text input in `edit`/`new`
  triggers **Save**. `Escape` in `edit`/`new` triggers **Cancel**; `Escape` in `view` clears the selection.
  Focus moves to the title input when entering `new`/`edit`, and to the detail pane heading when a row is
  selected by keyboard.
- The form never uses `required` HTML validation bubbles (no native popups); validation is done on submit and
  in the server.
- `lang="en"`, `aria-live="polite"` on the status/import line, no `autofocus` attributes.

## 10. Deferred UI (do **not** build)

Kanban/board view, drag-and-drop, bulk select, multi-pane tabs, charts/analytics screen, confidence/match
badges, AI buttons or AI text anywhere, tag chips, custom stage editor, saved filter presets, export buttons,
settings screen, onboarding tour, toasts stacked more than one, skeleton loaders, icons other than the text
glyphs named in §1.




