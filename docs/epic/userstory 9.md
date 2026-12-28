# User Story 9: Opt-In Job-Page Fetch & Heuristic Parser

## Use Case
As a user who already saved a posting, I want to click one button on that job and have its page read for me —
the responsibilities list, the salary range, the location, the years of experience, whether it takes OPT/CPT and
whether it sponsors — with the exact sentence as evidence for the sponsorship verdict, so I stop copy-pasting
disclaimers by hand and stop guessing at roles that quietly say "we do not sponsor".

## Stack
- `src/domain/jobParser.js` (new, pure): `parseJobPage(html)`, `pageText(html)`, `jobPostingJsonLd(html)`
- `src/enrich/jobPageFetcher.js` (new): `assertFetchableUrl(url, lookup)`, `isBlockedAddress(address)`,
  `fetchJobPage(url, options)` — the **only** module in `src/` allowed to call `fetch` or `node:http(s)`
- `src/http/routes/jobs.js`: `POST /api/jobs/:id/scrape`; `src/server.js` passes the fetcher in
- `public/app.js` only (`index.html` untouched): `Parse URL` button, the preview, `Apply parsed fields`
- Node 24+ built-in `fetch`, `node:dns/promises`, `node:net`; `node --test`

## What Already Exists (do not rebuild it)
- `AppError(code, message, { status, field })`, `sendJson`, `sendError` in `src/http/router.js`; the error
  envelope `{ error: { code, message, field? } }`; every handler's throw becomes JSON in the router.
- `PATCH /api/jobs/:id` writes exactly the fields in `FIELD_COLUMNS` and nothing else — after User Story 12 that
  includes `sponsorshipStatus`, `sponsorEvidence`, `responsibilities`, `optCptStatus`, `isContract`,
  `contractDurationMonths`, `earlyCareer`, `minYearsExp`, `salary` and `location`.
- `getJob(db, id)` answers `NOT_FOUND` for an unknown id; a job's landing page is stored in `url` (nullable).
- `src/domain/url.js` (`normalizeJobUrl`) — this story does **not** import it: the scrape route never accepts a
  URL from the request, it reads `job.url`.
- `docs/04` §3 records enrichment as "opt-in, later, separate module". This is that module.

## Intended Architecture

### `src/domain/jobParser.js` — pure, total, bounded
`parseJobPage(html)` takes a string and returns a **sparse** object: only the keys a rule actually matched, never
more than the ten below, never a raw page excerpt longer than the caps. It never throws (`''`, `null`,
truncated HTML and malformed JSON-LD all return `{}`). No I/O, no clock, no db, no `eval`, no `new Function`.

| key | type | cap | written by `PATCH` as |
| --- | --- | --- | --- |
| `responsibilities` | string, list items joined with `\n` | 1200 chars | `responsibilities` |
| `salary` | raw matched range text | 80 chars | `salary` |
| `location` | text | 60 chars | `location` |
| `minYearsExp` | integer 0–40 | — | `minYearsExp` |
| `optCptStatus` | `'yes'` or `'no'` | — | `optCptStatus` |
| `sponsorshipStatus` | `'likely'` or `'unlikely'` | — | `sponsorshipStatus` |
| `sponsorEvidence` | the sentence the verdict came from | 240 chars | `sponsorEvidence` |
| `isContract` | `true` | — | `isContract` |
| `contractDurationMonths` | integer 1–60 | — | `contractDurationMonths` |
| `earlyCareer` | `true` or `false` | — | `earlyCareer` |

**Sparse means sparse.** Absent = "no opinion": the parser never returns `sponsorshipStatus: 'unknown'`,
`optCptStatus: 'unknown'`, `isContract: false`, `salary: ''` or `earlyCareer: null`. That is what makes
`Apply parsed fields` safe — it cannot blank a value the user typed.

`pageText(html)` is the shared normaliser: drop `<script>`, `<style>`, `<noscript>` and comments; turn block
tags (`p`, `div`, `li`, `br`, `h1`–`h6`, `tr`, `td`) into newlines; drop every remaining tag; decode `&amp;`
`&nbsp;` `&lt;` `&gt;` `&quot;` `&#39;` `&rsquo;` `&ndash;` `&mdash;` and numeric `&#NNN;` / `&#xHH;`; normalise
the curly apostrophe to `'` and the en/em dash to `-`; collapse runs of spaces and of blank lines. Every regex
below runs on that text, never on raw HTML, so no pattern has to cope with markup.

`jobPostingJsonLd(html)` finds every `<script type="application/ld+json">…</script>` block, `JSON.parse`s each
inside `try/catch`, keeps objects whose `@type` is `JobPosting` (or an array containing it), and returns a plain
view of the first one: `{ employmentType, addressLocality, addressRegion, baseSalaryText }`. This is the
highest-confidence source: LinkedIn, Indeed and most ATS pages embed it.

### The rules, in the order they run
1. **JSON-LD first.** `employmentType` containing `CONTRACTOR` or `TEMPORARY` → `isContract: true`;
   `INTERN` → `earlyCareer: true`. `jobLocation.address.addressLocality` plus `addressRegion` →
   `location: 'Austin, TX'`. `baseSalary` (`value.minValue` / `maxValue` / `unitText`, or `value.value`) →
   `salary` as `$130,000 - $150,000 / yr` style text.
2. **Responsibilities (heading-anchored).** Find a heading or standalone line matching
   `/(?:roles?\s+and\s+responsibilities|key\s+responsibilities|responsibilities|what\s+you(?:'|)ll\s+do|what\s+you\s+will\s+do|duties|the\s+role)/i`
   that is followed by content, preferring the last such match that still has a following list. Take the `<li>`
   items of the block that follows (plain text, one per line), or, when there is no list, the text up to the
   next heading or 1200 characters. The heading line itself is never included. No heading → key omitted.
3. **Sponsorship (tri-state, negation wins).** Negation phrases: `we/they/the company do(es) not sponsor`,
   `cannot sponsor`, `can't sponsor`, `are unable to sponsor`, `not able to sponsor`, `will not sponsor`,
   `won't sponsor`, `no (visa|h-1b|immigration)? sponsorship`, `sponsorship is not available|offered|provided`,
   `without (visa|current|future)? sponsorship`, `must be (legally )?authorized to work … without sponsorship`,
   `does not sponsor`, `no h-1b`. Positive phrases: `visa|h-1b|employment|work sponsorship is
   available|offered|provided`, `we do sponsor`, `we will sponsor`, `will sponsor`, `happy to sponsor`,
   `h-1b transfer`, `sponsorship available`, `opt/cpt welcome`.
   **Any negation match anywhere on the page → `sponsorshipStatus: 'unlikely'`**, even when a positive phrase is
   also present; otherwise the first positive match → `'likely'`; otherwise both keys are omitted.
   `sponsorEvidence` is the sentence that contained the deciding match, trimmed, whitespace-collapsed, ≤ 240
   characters — a verbatim quote, never a paraphrase.
4. **OPT/CPT (independent of sponsorship).** Refusal — `no opt`, `no cpt`, `opt|cpt (is|are) not
   accepted|available|supported|eligible|offered`, `not accepting|able to accept opt|cpt` → `optCptStatus: 'no'`.
   Otherwise a mention — `\bopt(?![\w-])`, `\bcpt(?![\w-])`, `\bf-?1\b`, `optional practical training`,
   `curricular practical training`, `stem opt` → `'yes'`. Neither → omitted. The lookaheads keep `opt-in`,
   `option` and `optimize` out.
5. **Salary (text).** First `(USD |\$|€|£)\s?\d…` range, optionally with `/yr`, `/hr`, `/month`, `per year`,
   `annum`; failing that, a `120,000-140,000 USD/yr` style range that carries a period word (the period word is
   what keeps `2015-2020` and `Founded in 2015` out). Stored verbatim, trimmed, ≤ 80 characters.
6. **Location (text).** Only when JSON-LD gave none: `Location: Austin, TX`, or a line starting `Based in …` /
   `Located in …`, ≤ 60 characters.
7. **Years of experience.** In order: `(\d{1,2})\s*[-–to]{1,3}\s*(\d{1,2})\s*\+?\s*years?` → the lower bound;
   `(\d{1,2})\s*\+\s*years?` → that number; `at least|minimum( of)?\s*(\d{1,2})\s*years?` → that number;
   `(\d{1,2})\s*years?(?:\s+of)?\s+(?:relevant\s+|related\s+)?experience` → that number. First hit wins, clamped
   to 0–40, stored as `minYearsExp`. No number → omitted.
8. **Contract.** `\b(contract|contractor|contract-to-hire|fixed[- ]term|temporary|temp\s+to\s+hire|
   temp-to-perm|w-?2|1099|contingent)\b` → `isContract: true`. Duration is read **only from the sentence that
   matched a contract word**, so a "12 months" in a benefits paragraph is not a contract length:
   `(\d{1,2})[- ]months?` → that number; `one|1[- ]year` → 12; `two|2[- ]year` → 24; `three|3[- ]year` → 36;
   `six[- ]month` → 6; `twelve[- ]month` → 12; `(\d{1,2})[- ]year` → number × 12; clamped to 1–60.
9. **Early career.** `\b(early[- ]career|new\s+grad(uate)?|entry[- ]level|junior|associate[- ]level|
   recent\s+graduate|0\s*[-–]\s*[12]\s*years?|1\+?\s*year(?:s)?(?:\s+of)?\s+experience)\b` → `earlyCareer: true`.
   Otherwise, when the `<title>` or the first `<h1>` contains `\b(senior|sr\.?|staff|principal|lead|manager|
   director|architect)\b` → `earlyCareer: false`. Otherwise the key is omitted.
10. **Independence is a rule, not an accident.** Rules 3, 4 and 8 never consult each other: a "1-year contract"
    that also says "must be authorized to work without sponsorship" yields `isContract: true`,
    `contractDurationMonths: 12` **and** `sponsorshipStatus: 'unlikely'` with that sentence as evidence. A
    twelve-month contract is not evidence of anything about visas, and the parser must never pretend it is.

### `src/enrich/jobPageFetcher.js` — the only outbound door
`fetchJobPage(url, options)` returns `{ html, finalUrl, truncated }`; it throws `AppError` on anything else.

```js
export function isBlockedAddress(address)              // pure: IP string -> boolean
export async function assertFetchableUrl(url, lookup)  // resolves DNS, throws AppError
export async function fetchJobPage(url, options = {})  // options: lookup, fetchImpl, timeoutMs, maxBytes, maxRedirects
```

- **The address guard, in order:**
  1. `new URL(url)` must parse, scheme must be `http:` or `https:` (no `file:`, `data:`, `javascript:`, `ftp:`).
  2. No `username` or `password` in the URL.
  3. Port must be empty, `80` or `443`.
  4. Hostname must not be `localhost`, end in `.localhost`, `.local`, `.internal`, `.lan`, `.home.arpa`, or be a
     single label with no dot.
  5. `lookup(hostname, { all: true })` (`node:dns/promises` by default) → **every** returned address must pass
     `isBlockedAddress`; a resolution failure is a `502 FETCH_FAILED`.
  6. `isBlockedAddress` blocks loopback (`127.0.0.0/8`, `::1`), private (`10/8`, `172.16/12`, `192.168/16`,
     `fc00::/7`), link-local (`169.254/16`, `fe80::/10`), CGNAT (`100.64/10`), multicast and reserved ranges,
     `0.0.0.0`, `::`, documentation ranges (`192.0.2/24`, `198.51.100/24`, `203.0.113/24`, `2001:db8::/32`), and
     an IPv4-mapped IPv6 address (`::ffff:127.0.0.1`) is unwrapped and re-checked as IPv4. Anything that is not
     a parseable IP is blocked.
- **Redirects** are followed manually, at most three: `redirect: 'manual'`, then the `Location` header resolved
  against the current URL and put through the whole guard again. A redirect to a private address is a `400`
  with `code: 'FETCH_BLOCKED'` — it never becomes a second, unguarded request.
- **Request:** `AbortSignal.timeout(timeoutMs)` with `timeoutMs` default 8000; `headers: { 'user-agent':
  'JobTracker/1.0 (local job tracker; single-page opt-in fetch)', accept: 'text/html,
  application/xhtml+xml;q=0.9', 'accept-language': 'en-US,en;q=0.9' }`; `cache: 'no-store'`; no cookie jar, no
  `Authorization` header, no proxy, no retry — one click is one request.
- **Response:** a non-2xx is a `422 FETCH_REJECTED` with `the site refused the request (HTTP 403)` in the
  message (401, 403, 404, 410 and 429 included), a 5xx or a network throw is `502 FETCH_FAILED`, a timeout is
  `504 FETCH_TIMEOUT`, and a `Content-Type` that is not `text/html` or `application/xhtml+xml` is
  `422 FETCH_UNSUPPORTED_CONTENT` (a PDF link is not a page). The body is read through the stream reader and
  capped at `maxBytes` (512 KiB, default): past the cap the reader is cancelled and the partial text is parsed
  with `truncated: true` — the top of a job page carries the description, and a 4 MB page is not read to the end.
- Every option is injectable so tests never touch the network: `fetchImpl` (default `globalThis.fetch`) and
  `lookup` (default `dns.lookup` from `node:dns/promises`).

### `POST /api/jobs/:id/scrape`
- Four segments, so it cannot collide with the three-segment routes; no body is required and **no URL is
  accepted from the request** — the URL is `job.url` as stored. A job with `url: null` is
  `400 VALIDATION_ERROR` with `field: 'url'` and the message `job <id> has no url to parse`; an unknown id is
  the ordinary `404 NOT_FOUND`.
- Flow: `getJob(db, id)` → `fetchJobPage(job.url)` → `parseJobPage(html)`. Response `200`:
  `{ job, parsed }` where `job` is the stored row unchanged and `parsed` is the sparse object of the parser
  (`{}` when nothing matched — still a `200`, with `parsed: {}`). **Nothing is written**: no column changes, no
  `stage_events` row, `updated_at` untouched. `source_board`, `source_board_url` and `source_board_manual` are
  never read or written here.
- Errors are the fetcher's `AppError`s unchanged (`FETCH_BLOCKED` 400, `FETCH_REJECTED` 422,
  `FETCH_UNSUPPORTED_CONTENT` 422, `FETCH_FAILED` 502, `FETCH_TIMEOUT` 504) plus its `VALIDATION_ERROR` 400 for
  a URL that fails the guard. The server never crashes and the stored page is never logged.
- `registerJobRoutes(router, { db, fetchJobPage })` gains a second dependency: `src/server.js`'s `createServer`
  already calls it as `registerJobRoutes(router, { db })`, so it becomes
  `registerJobRoutes(router, { db, fetchJobPage: fetchJobPage ?? defaultFetchJobPage })` with an optional
  second argument `createServer({ config, db, fetchJobPage })` (defaulting to the real fetcher) — one line each,
  and the existing call sites keep working. A test passes a stub, so `tests/scrapeRoute.test.js` runs offline.

### UI
- `#parse-url` — a `Parse URL` button in the detail pane actions, next to `Edit`, enabled only when
  `state.detail.job.url !== null`; while it runs its text is `Parsing…` and it is disabled. The detail pane is
  built in `app.js` (`renderView`), so the button and the preview carry their ids through
  `el('button', { attrs: { id: 'parse-url', type: 'button' }, text: 'Parse URL' })` — **no `index.html` change is
  needed for this story**, and the existing `Edit` / `Delete` buttons keep no id and are not touched. Its busy
  flag is `state.busy.parseUrl` (added to the existing `state.busy` object and rendered like
  `state.busy.delete` does for the `Delete` button).
- On `200` the response's `parsed` object is held in `state.parsed` (cleared whenever another job is selected)
  and `#parse-preview` renders inside the detail pane: a `<dl>` of the matched fields with these labels, in this
  order, skipping keys that are absent — `Responsibilities`, `Salary`, `Location`, `Years of experience`,
  `OPT/CPT`, `Sponsors`, `Evidence`, `Contract`, `Contract length`, `Early career` (the table column labels of
  User Story 8 where one exists, so the preview and the table read the same) — the evidence sentence in quotes,
  and two buttons — `#apply-parsed` (`Apply parsed fields`) and `#discard-parsed` (`Discard`). A value is shown
  with the same cell text User Story 8 uses for that column (`Yes` / `No`, `Likely` / `No sponsorship`,
  `Yes (12m)`) so the preview and the table never describe the same job differently.
- `Apply parsed fields` sends one `PATCH /api/jobs/:id` containing **only** the keys present in `state.parsed`,
  then closes the preview, reloads the list and the detail pane and shows the usual status line; `Discard`
  clears `state.parsed` and nothing else. There is no auto-save and no retry.
- On any error the existing error banner shows the message (`could not read that page: the site refused the
  request (HTTP 403)`); the job is unchanged.
- All of it is built with `el()` and `textContent`. The parsed strings come from an untrusted web page, so no
  `innerHTML`, no `href` built from `sponsorEvidence`, no `title` attribute holding more than 240 characters.

## Intended Use Case
1. User opens a saved job whose page says "This is a 1-year contract. We do not sponsor visas." and clicks
   `Parse URL`: after a moment the preview lists `Contract: Yes`, `Contract length: 12 months`,
   `Sponsors: No sponsorship` and `Evidence: "We do not sponsor visas."`.
2. User reviews the preview, clicks `Apply parsed fields`, and the job's detail pane now carries the values;
   the table's `Sponsors` cell reads `No sponsorship` and the evidence sentence is stored verbatim.
3. User filters `Contract only` + `Sponsors: No`: the job drops out, and the filter bar proves why.
4. A page behind a paywall answers `403`: the banner says `could not read that page: the site refused the
   request (HTTP 403)`, nothing was saved, and the app keeps working.
5. A page that mentions neither visas nor contract terms yields `parsed: {}` and a preview that says nothing was
   found — no invented verdicts.

## Constraints
- `parseJobPage` is pure and total: string in, plain object out, never a throw, never more than 1200 characters
  of page text in the response, never a raw HTML snippet.
- `src/enrich/jobPageFetcher.js` is the only file in `src/` that calls `fetch` or `node:http(s)`; nothing else
  may, including tests. The `PROMPT-v2.md` G3 line is narrowed to "no hit outside that file", not dropped.
- The scrape route writes nothing, accepts no URL from the client, and never touches `source_board`,
  `source_board_url` or `source_board_manual`. `PATCH` stays the only writer, and `source_board_manual = 1`
  remains the rule that protects a manual board choice.
- No new environment variable, no npm dependency, no headless browser, no crawl loop, no retry, no scheduled
  fetch, no CAPTCHA or paywall circumvention, no login.
- `public/app.js` unchanged in kind: `el()` / `textContent` only, no `innerHTML`, no new file in `public/`.
- `tests/theme.test.js` is not edited; `tests/readOnlyGuard.test.js` gains only the one allowlist line for
  `src/enrich/jobPageFetcher.js`.

## Best Case Scenario
A Greenhouse or LinkedIn posting with a `JobPosting` JSON-LD block and a "Responsibilities" list yields
`responsibilities` (three bullets, 400 characters), `salary: '$130,000 - $150,000 / yr'`,
`location: 'Austin, TX'`, `minYearsExp: 2`, `isContract: true`, `contractDurationMonths: 12`,
`earlyCareer: false`, `optCptStatus: 'yes'`, and one click later the row carries all of it — and a posting that
says "we do not sponsor" ends up flagged with the exact sentence, impossible to miss and impossible to
hallucinate.

## Suggested Tests
1. `tests/jobParser.test.js` (new): inline HTML fixtures for every rule of "The rules" above —
   heading-anchored responsibilities (`<h2>Roles and Responsibilities</h2><ul>…</ul><h2>Benefits</h2>` takes
   only the three `<li>` texts, the heading never included; the 1200-character cap; no heading → key absent);
   negation `We do not sponsor visas.` → `unlikely` + verbatim evidence; positive `Visa sponsorship is
   available.` → `likely`; negation **and** positive on one page → `unlikely`; ambiguous `Please state your visa
   status.` → neither key; `OPT/CPT welcome` → `optCptStatus: 'yes'`; `We do not accept OPT` → `'no'`; the word
   `opt-in` and `option` → no `optCptStatus`; salaries `$130,000 - $150,000 per year`, `$45/hr`,
   `120,000-140,000 USD/yr`, and a page whose only number is `Founded in 2015` → no `salary`; experience
   `3-5 years of experience` → 3, `2+ years` → 2, `at least 1 year` → 1; contract `This is a 1-year contract.`
   → `isContract` + 12, `6-month contract` → 6, `two-year fixed-term` → 24, `contract` alone → `isContract`
   only, and a benefits line mentioning 12 months with no contract word → neither; early career `New grad
   program` → `true`, `<title>Senior Data Analyst</title>` with no early wording → `false`, neither → absent;
   independence: a 1-year contract that says `must be authorized to work without sponsorship` sets all three;
   JSON-LD `JobPosting` with `employmentType: 'CONTRACTOR'`, `jobLocation` and `baseSalary` → `isContract`,
   `location`, `salary`; `employmentType: 'INTERN'` → `earlyCareer: true`; malformed JSON-LD is ignored;
   `parseJobPage('')`, `parseJobPage('<html>')` and a truncated page return an object and never throw; no result
   contains a key outside the ten, and no string exceeds its cap.
2. `tests/scrapeRoute.test.js` (new, offline): build the app with a stub `fetchJobPage`. `200` returns
   `{ job, parsed }` and the row in SQLite is byte-for-byte unchanged afterwards (including `updated_at`); `{}`
   from the parser is still `200`; unknown id → `404`; a job with `url: null` → `400` with `field: 'url'`; a
   stub that throws `FETCH_REJECTED` → `422`, `FETCH_FAILED` → `502`, `FETCH_TIMEOUT` → `504`, `FETCH_BLOCKED`
   → `400`, all as the JSON envelope; `assertFetchableUrl` with a stub `lookup` returns a `400
   VALIDATION_ERROR` for `file:///etc/passwd`, `javascript:alert(1)`, `data:text/html,x`, `http://localhost/x`,
   `http://127.0.0.1/x`, `http://169.254.169.254/latest/meta-data/`, `http://10.0.0.5/x`,
   `http://192.168.1.1/x`, `http://[::1]/x`, `http://example.com:8080/x`, `http://user:pw@example.com/`,
   `http://intranet/x`, and passes a public host whose stub lookup answers `93.184.216.34`;
   `isBlockedAddress` table for every range listed, including `::ffff:127.0.0.1` blocked and `8.8.8.8` allowed;
   a stub `fetchImpl` answering `302` with a `Location` of `http://127.0.0.1/admin` → `400 FETCH_BLOCKED` with
   no second request issued.
3. `tests/uiGuards.test.js` (extended): the ids `parse-url`, `parse-preview`, `apply-parsed` and `discard-parsed`
   appear in `app.js` (the whole detail pane is built there, `index.html` is not edited — the guard asserts the
   four ids are absent from `index.html` so a stray static duplicate cannot appear); the strings `Parse URL`,
   `Apply parsed fields`, `Discard` and `Parsing…` appear in `app.js`; the button is created with
   `url === null` disabling it; `app.js` still contains no `innerHTML`.
4. `tests/readOnlyGuard.test.js` (extended): the fetch/`node:http` scan is narrowed to an allowlist —
   `src/enrich/jobPageFetcher.js` may match, every other file under `src/` must not — and
   `src/domain/jobParser.js` imports nothing.
5. `npm test`: green, fully offline.

## Gate Impact
`PROMPT-v2.md` G1's inventory and G3's fetch line both change once this lands: two new test files
(`jobParser.test.js`, `scrapeRoute.test.js`, suite 23 files) and one new module allowed to call `fetch`. The
schema is untouched; `tests/persistence.test.js` does not change.
