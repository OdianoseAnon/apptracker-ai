# User Story 8 (Polish): Excel Light Default, Full-Width Table and Resizable Panes

## Use Case
As someone who lives in a spreadsheet all day, I want AppTracker.AI to open like a clerical Excel sheet in a
light office palette, with the Table view taking the whole viewport instead of being squeezed into the narrow
left master column next to a detail drawer — so a dense 11-column table stays readable and I can drag the pane
split and the column edges to whatever widths my screen can carry.

## Context
The screenshot behind this story is clear: in **Table** mode the spreadsheet is still trapped inside the narrow
left master column while the detail drawer sits beside it, squeezing the cells into unreadable boxes and leaving
the neon-blue/black dark theme as the default. Flipping the defaults to an **Excel/clerical office light
palette**, making **Table** mode take over the full viewport (no side-by-side detail drawer), and adding
**draggable split/column resizing** solves every part of that layout complaint without touching the
`localStorage` data model.

## Stack
- `public/index.html`: `<html data-theme="light">`, the pre-paint script default, the `Dark mode` toggle button,
  `<main class="layout" id="layout" data-view="cards">` and `#pane-splitter`
- `public/styles.css`: the `:root[data-theme="light"]` block, `.layout[data-view="table"]`, `.splitter`,
  `.col-resizer`, `.inspector-bar`
- `public/app.js`: `state.theme`, `state.view`, `state.inspectorOpen`, `state.splitRatio`, `state.colWidths`,
  the `appTracker.splitRatio` and `appTracker.colWidths` keys
- `tests/theme.test.js`, `tests/uiGuards.test.js`; `node --test` (126 tests, zero npm dependencies)

## What Already Exists (do not rebuild it)
- The data model in `public/storage.js`: the document under `appTracker.data`, the eleven `TABLE_COLUMNS`, the
  filters, the CSV export and the board/metadata validation. This story never changes it.
- The dual theme system of User Story 4: the two `:root[data-theme="…"]` token blocks, `#theme-toggle`, the
  `appTracker.theme` key and the pre-paint inline script. Dark mode stays, it is just no longer the default.
- The Cards/Table toggle of User Story 7 (`appTracker.view`), the column toggles (`appTracker.hiddenColumns`),
  the inline cell editors (`Stage`, `Board` with `↗`, `Contract`, `OPT/CPT`, `Sponsors`, `Salary`, `Location`)
  and the Sort state shared with the headers.
- The detail pane: view, Edit and New forms, Notes, History and Responsibilities, Escape to deselect.

## What Changed
- **Light is the default theme:** `#f3f6f4` page, `#ffffff` sheets, `#d0d7de` gridlines, `#0f172a` ink,
  `#1d6f42` Excel-green accents, `#1f2937` focus rings, tabular numerals. Dark mode stays one click away on the
  `Dark mode` toggle (`aria-pressed` tracks it).
- **Table mode owns the viewport:** `data-view="table"` on the layout collapses the grid to a single column,
  hides the splitter, and turns the detail pane into a fixed slide-over inspector that only appears on demand
  (row `Inspect` button, title click, `+ Add job`, or while a form is open). `Close` or Escape dismisses it.
  Notes, History and Responsibilities are still one click away.
- **Resizable panes:** a drag handle (and arrow/Home/End keys) between the card list and the detail pane in
  Cards mode, ratio persisted under `appTracker.splitRatio` (clamped 0.2–0.8).
- **Resizable columns:** a drag handle on every header edge (`table-layout: fixed` plus a `<colgroup>`), widths
  persisted under `appTracker.colWidths`, double-click resets a column, and long titles clip to one line with a
  `title` tooltip instead of wrapping rows into tall blocks.

## Copy-Paste Cline Prompt

````markdown
Update AppTracker.AI (keeping zero npm dependencies, Node 24+ built-ins, and localStorage persistence):

1. Default theme: switch the default theme in public/index.html and public/styles.css to an Excel/clerical office light theme (crisp white cells, cool slate/gray grid borders, dark slate text, muted spreadsheet-green accents, tabular-nums), keeping dark mode toggleable.
2. Full-viewport Table mode: when view === 'table', hide the master card list and side detail pane so the table spans the full width with sticky headers and horizontal scroll. Add an optional slide-over/modal inspector or row action only when explicitly opened.
3. Resizable split & columns: add a draggable pane splitter in Cards mode (persisted in localStorage) and draggable column-width handles on table headers (persisted in localStorage); clamp wrapped titles with ellipsis + title tooltip.
4. Keep all 120 existing tests passing and update uiGuards/storage/table tests for the new layout defaults.
````
