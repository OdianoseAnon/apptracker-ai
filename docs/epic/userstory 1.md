# User Story 1: Jobright-Inspired UI & Layout Overhaul

## Use Case
As a job seeker managing saved roles in Job Tracker, I want the web UI to resemble the clean Jobright.ai layout (left navigation rail, pill filter rows, scannable job cards with a right-hand score/sponsorship panel, and a right-hand user profile sidebar) so I can triage postings quickly without clicking into every row.

## Stack
- Vanilla HTML5 (`public/index.html`)
- Vanilla CSS3 with CSS Custom Properties (`public/styles.css`)
- Vanilla ES Modules (`public/app.js`)
- Served by existing Node 24+ HTTP server (`src/server.js`)

## Intended Architecture
- **3-Column Shell (`display: grid`):**
  1. **Left Rail (~64px):** Icon buttons for `Jobs` (feed), `Favorites`, `Hidden`, `Profile`, `Import from Brave`, and `+ Add job`.
  2. **Center Feed (`1fr`):**
     - Top bar: View title (`JOBS`), search input (`Search by title or company`), and sort dropdown, populated from `GET /api/meta` `sorts` exactly as v1 already does — six options in v2: `Updated`, `Match %`, `Newest`, `Applied On`, `Next action`, `Title`.
     - Two filter-pill rows: Row 1 (`Location`, `Role / Title`, `Seniority`, `Employment Type`, `Work Mode`), Row 2 (`Stage`, `Industry`, `Sponsorship`, `Hidden Jobs`, `Favorites Only`, `Clear Filters`). Each pill maps to one `GET /api/jobs` query param (`location`, `q`, `seniority`, `employmentType`, `workMode`, `stage`, `industry`, `sponsorship`, `includeHidden=1`, `favoritesOnly=1`); the option lists for the enum pills come from `GET /api/meta` (`workModes`, `employmentTypes`, `seniorities`, `sponsorships`), so the labels live in one place. The left-rail views use the same params: `Favorites` → `favoritesOnly=1`, `Hidden` → `includeHidden=only`.
     - **Job Card anatomy** (matching the Jobright layout):
       - Left body: freshness pill (`e.g. 9 minutes ago` / `Imported today`), `Early applicant` pill, job title, company + industry/stage subtitle, **2×3 metadata grid** (Location, Employment Type, Salary, Work Mode, Seniority, Years Exp), and bottom action row (applicant count, `Hide`, `Favorite`, `Edit`, `Open URL` / `Mark Applied`).
       - Right accent panel: circular match percentage ring (`0–100%`), label (`STRONG MATCH` ≥80, `GOOD MATCH` 60–79, `PARTIAL MATCH` <60), and sponsorship check line. All three come straight from the API response: `job.match` (`score`, `label`, `reasons`) and `job.sponsorshipStatus`. Sponsorship copy: `confirmed` → `✓ H1B Sponsor Confirmed`, `likely` → `✓ H1B Sponsor Likely`, `unknown` → `? Sponsorship Unknown`, `unlikely` → `✕ No Sponsorship`.
  3. **Right Sidebar (~280–320px):** Local profile summary card (avatar initial, display name, target role tags, quick `Edit Profile` button), plus quick-filter shortcuts that only set `GET /api/jobs` params: `Needs Sponsorship` → `sponsorship=likely,confirmed`, `New Grad` → `seniority=new_grad`, `Overdue Follow-ups` → `overdue=1`.
- **Responsive Rule:** Below `1100px`, collapse the right sidebar above/into a drawer; below `800px`, keep single-column cards and a compact top bar.
- **No Frameworks / No Build Step:** Zero external CSS libraries or icon CDNs; use inline SVG icons.

## Intended Use Case
1. User opens `http://127.0.0.1:4317`.
2. Immediately sees their profile summary on the right, active filters at the top, and scannable cards in the center with match score + sponsorship status visible at a glance.
3. User clicks **Hide** or **Favorite** directly on a card without opening an edit form.
4. User switches between **Jobs**, **Favorites**, **Hidden**, and **Profile** views via the left rail.

## Constraints
- Zero external assets, fonts, CDNs, or npm packages.
- Preserve all existing v1 functionality: `+ Add job`, `Import from Brave`, edit/delete job, stage transitions, stage-event history, and overdue markers.
- Keyboard accessible: focus rings, `aria-label` on icon buttons, `Enter`/`Space` card selection.
- Light and dark mode tokens preserved via CSS custom properties.
- Copy: the strings quoted in this story are the v2 additions to the v1 copy rules of `docs/03` §6 — render them verbatim, and never reword a v1 string.

## Best Case Scenario
Every imported or manually added job renders cleanly even when optional metadata is blank (showing graceful placeholders like `Location TBD` or `—` instead of broken layouts), and clicking any filter pill updates the visible list instantly via `GET /api/jobs?...`.

## Suggested Tests
1. **Static Parse & Zero-Dep Gate:** `node --check public/app.js` passes; no external `http://` or `https://` `<link>`/`<script>` tags in `public/index.html`.
2. **Smoke Render Check:** `GET /`, `/app.js`, and `/styles.css` all return `200` with correct MIME types.
3. **Interactive Manual Check:** Verify switching left-rail tabs (`Jobs` / `Favorites` / `Hidden` / `Profile`), toggling a card's favorite/hide buttons, and confirming the filter pills update the displayed cards cleanly across desktop and narrow (`≤900px`) widths.
