# Data guide (schema the daily refresh must follow)

Every live town has four files in `data/<town>/`. All towns use the same page (`index.html`), so every field below means the same thing in every town. Never use em dashes. Every fact carries its source URL.

## record.json (the town's official record)
- `about`: as_of (YYYY-MM-DD), records_from, documents_used, note.
- `town`: name, state, **body** (the governing body's full name, e.g. "City Council", "Board of Aldermen"), **bodyShort** ("Council", "Aldermen"), **members** ("councilors", "aldermen"), registeredVoters, registeredByWard {ward: count}, turnout2025 {ballots, registered, pct}, sources {election, roster, wards, voters?}, demoAddress (City Hall, used as the demo address on the Verify sheet), nextCityElection, financeNote?, contactNote?.
- `next_council_meeting`: {date, items:[{item, from}]}. Items earlier meetings scheduled for it; replace with the posted agenda once it is out.
- `issues`: curated live issues {id, title, topic, status, next, summary, points[], keywords[], sources[], scope, related[]}. Edit status/next/points when a related decision happens; never add opinion.
- `council_meetings` (newest first): {body, date, minutes_url, minutes_status draft|final|agenda only, ocr, attendance{present[],absent[]}, headline, decisions[], discussed[], public_comment[], coming_up[]}.
  - decision: {title, detail, outcome, moved_by, seconded_by, roll_call, dissent[], topic, dollars, ordinance_reading, needs_review, review_note}.
  - `outcome` copied exactly as recorded ("passed 8-0", "failed 3-5", "passed unanimously"). Never inferred.
  - `roll_call` only when members are listed by name. `dissent` holds the named minority (for a failed motion, the members who voted yes).
  - `needs_review: true` + `review_note` wherever the minutes are ambiguous or contradict themselves.
- `roll_call_votes`: [{date, title, outcome, yes[], no[], url}], newest first. Names are each member's `last` key.
- `attendance`: {Last: {present, total}} since `attendance_from` (the start of the current term).
- `officials`: council [{name, last, role, votes2025, term, ward?, contact?}] with the mayor first (each `last` must be unique; use "F. Last" when two share a name), councilNote, railNote (one line under "Your <body>"), rollCallNote?, staff[], schoolBoard {note, members[]}, commissions[], boards[{name, meets, does, url}].
- `board_meetings` (newest first): {body, date, record_url, record_type, headline, items:[{address, applicant, request, decision, vote, conditions[], topic, needs_review, review_note}], policy_items[]}. Requests in plain English with jargon explained once in parentheses, e.g. "a variance (permission to break a zoning rule for this one property)".
- `budget`: fiscalYear, fundLabel?, adopted, adoptedVote, generalFund, priorGeneralFund, changePct, departments[{name, fy26, fy27, note}], departmentsNote, drivers[], revenue, taxRate {fy27Estimate|null, fy26, per? (100 when the rate is quoted per $100 of value; leave out for per $1,000), rateLabel?, note, components[{name, fy26, fy27, parts?[{name, fy26}]}], history[{fy, rate, note}], medianHome}, taxDollar? {label, items[{name, pct, note?}], source?, sourceLabel?} (the town's own split of a tax bill; the Budget page turns it into dollars of the visitor's estimate, and falls back to the rate's components when a town has not published one), enterprise[], waterSewerBill?, debtOutstanding?, valuation?, cip?, sources{}. Any block the town doesn't publish is null and the page hides it.
- `resident_requests` (optional): {items:[[title, topic]], clockStart, origin, note, source{label,url}, idPrefix?} for requests residents already filed through the town's own process.
- Topic tags: Housing & zoning, Parking & transportation, Budget & taxes, Schools, Public safety, Parks & recreation, Infrastructure & utilities, City buildings & facilities, Environment & resilience, Downtown & business, Historic preservation, Government & elections, Arts & culture, Health & human services, Other.

## local.json (the local desk)
- `notices`: {date, kind, title, detail, source{label,url}, strip?, stripLine?, oneLiner?, until?}. `strip` (3 words max) + `stripLine` (8 words max) put a dated happening in Home's "this week" cards. `oneLiner` puts it in Home's "In town" list.
- `events`: {date, time, title, venue, town, kind, url, source, price?, note?, about?, about_src?}. Next 45 days only. `events_as_of`. `about` is the preview shown on event cards: one or two plain sentences on what happens there, written from the event's own page (`url`). If the description came from another page, such as the organizer's own site, put that address in `about_src`. Leave `about` out when the page could not be opened; never guess one from the title.
- `business.closures/openings`: {name, what, date, detail, source{label,url}}.
- `housing`: `<town id>` {source, url, period, median, yoy, sold, soldLabel, soldLastYear, dom, domLastYear, overList, note}, `region` {source, url, reported, period, towns, summary} (or Portsmouth's `seacoast` block), records[{what, price, note, date, tagline?, source?}].
  - `lmu` (Housing page, the market tiles; NH towns): the NH REALTORS Local Market Update. {area, type, period ("October 2026"), monthLabel, asOf, source {label, url}, note, metrics [{k, label, m [last year, this year] for the month, y [last year, this year] year to date (optional), fmt "money" | "pct1" | "dec1"}]}. Keys used for the tiles: median, closed, pending, dom, pctList, supply, inventory (others show only in the full table). Copy every figure from the report; it covers single-family homes only.
  - `sales` (Housing page, Recent sales): [{addr, price, date, type "house" | "unit" | "land", beds?, baths?, sqft?, lot? (land)}], newest first. `type` is "unit" when the address has a unit number. Never add buyer or seller names. `salesSource` {label, url, count (the source's own total for the past year), since, note}: the note must say the list is not every sale when it is not.
  - `byType` (Housing page; San Francisco): {title, area, period, source {label, url}, facts [{label, value, sub}], rows [{label, median, medianYoy, sales, salesYoy, inventory, inventoryYoy}], note}.
  - `seacoast` / `region` single-family and condo blocks may use {median, yoy, ytdMedian, ytdYoy, sales, salesChange, note}.
- `election`: block for the next election; the page hides it after the date.
- `safety` (Police and fire page): {as_of, note, alerts{name,url}, police{name, chief{name,since,src}, nonEmergency, address, site, oversight, logsUrl, logsNote, logDigest[{date, calls, top[[type,count]], arrests, url}], stats[{label,value,year,src}], recent[{date, kind, title, detail, area, source{label,url}}], programs[{name,detail,url}], social[{platform,url}]}, fire{same, plus stations[{name,address}], burnPermits, liveIncidents{name,url}}}. **Never include names** of people arrested, charged, injured or involved, and no home addresses. Police and fire items never go on Home or into notifications.
- `social`: accounts[{who, level, role, platform, url, type Official|Campaign, source}], notListed[].
- `links`, `newsSources`, `notHere[{title, text, url?, label?}]`, `posts` (snapshot fallback for the Social feed; the live feed comes from /api/feed?town=<id>).

## beyond.json
County, state and federal officials with sourced positions: as_of, note, ballot_note, ward_reps {ward: [person keys]}, levels[{id, title, blurb, people[]}], people {key: {name, party, office, level federal|state|house|county, since, status, statusSrc?, positions[[issue, stance, quote, where/when]], caveat?, src{label,url}, contact?}}. Update after every election from official results.

This file feeds the Meet your representatives page (`#beyond`), which lists the local governing body from `record.json` first and then these people. Fields added Dec 2026:
- A person can be in office (`since`, a year), elected and waiting (`elect: true`, with `takes` when the date is sourced, like "Jan. 6, 2027"; no `since`), or on the way out (`until`, a date label, or `leaving: true` when the end date is not sourced). `status` states the election result in a sentence and `statusSrc` (and `statusSrc2`) is where that result was read. A level lists the people on the way out under `leaving[]`; they show under Leaving office until they are removed.
- `cand` is the person's id in `candidates.json`. The profile then shows the record gathered for the election: the AI summary, background, experience, education, votes on record and positions by topic. A state's file has no `candidates.json`, so it carries the same record inline as `profile`. Keep `candidates.json` in the town's files for as long as any `cand` points at it; before removing it, copy each linked record into this file as `profile`.
- `filing` (legislature, state, county, federal or local) picks the Money and disclosures text from `money`: `money.<filing>.disclosure` and `.campaign` are each {text, source}, and `money.netWorth` is the one line on why no net worth is shown. Write only what the law or the filing office's page says.
- `photo` {src (https), alt, credit, page} is optional. Add one only when the official or their office supplied it or its license is clear; without it the profile shows initials.
- `handover` {kicker, title, text} is the note at the top of the page between an election and the day the winners take office. `electedOn` is the short date used on the "Elected" tag. `notYet` [{label, text}] is the Not shown, and why box.
- No field holds a political label, a score or a net worth figure. Party is the one the person ran under, from the source.

## feeds.json
Official sources for the live feed: [{id, who, platform, type rss|atom|bluesky, url | actor, person?, tag?}]. `tag: "safety"` routes police and fire feeds to the Police and fire page instead of Social. Only add accounts the office itself lists.

## Known limits
- Portsmouth: local campaign finance is paper-only at the City Clerk. School Board agendas are on Google Drive; Police Commission on PowerDMS. Most council votes are tallies only.
- Nashua: see `notes` in each Nashua file's research log in UPDATE.md.

## local.json: paper (Home local news)
`name`, `url`, `asOf`, `note`, and `headlines` (newest first): `title` exactly as published, article `url`, `date` (YYYY-MM-DD). Headlines and links only. A feeds.json source with `"type": "links", "tag": "news"` lets the live site read newer headlines from the paper's homepage.

## local.json: safety.benchmarks (Home and Police and fire comparisons)
`year`, `note` (shown on the Police and fire page), `homeNote` (shown on Home), `fireNote`, `sources` [{label, url}], and `items`: each has `id`, `label`, `unit`, `year`, `better` ("lower" or "neutral"), `town`, `nh`, `us` (rates; `nh` may be null), optional `counts` {town, nh, us}, `def`, optional `usLabel`/`usWho` when the U.S. figure is a peer group, and `home: false` to keep an item off Home. Town, NH and U.S. figures in one item must be the same year and definition.

## local.json: safety.trends (Police and fire page, "Trends")
`sub`, `note`, optional `town` (for an area such as the valley: the trends show in the all-towns view and for that town only), `charts` and `tables`.
- `charts`: each has `id` (unique on the page), `title`, `sub`, `period` ("month" with x values "YYYY-MM", or "year" with "YYYY"), `unit`, `series` [{label, points [[x, value]]}] (up to 3 series; leave a missing year out and the line breaks there), `source` {label, url}, `note`. Monthly charts get a yearly-total table; yearly charts list each year.
- `tables`: each has `id`, `title`, `sub`, `cols`, `rows` as [name, this year, last year, ...extra columns] (the Change column is computed from the first two numbers), `note`, `source`; `ward: true` when rows are wards or districts, which adds a "your district" picker and marks the row only after the person picks it.
- San Francisco's monthly series come from DataSF (Socrata, data.sf.gov): incident reports `wg3w-h783` (count distinct `incident_id` by month of `incident_date`), dispatched calls `2zdj-bwza` (agency Police, by month received), fire and EMS `nuek-vuh3` (count distinct `incident_number` by month of `received_dttm`). FBI yearly rates are the town, state and U.S. figures published by the FBI (read via OpenCrime). Refresh monthly; the latest month fills in as reports are approved.

## business.json: economy (Business page, "The local economy"; Layout 2 Business block)
{area, asOf, tiles [{label, value (display string), sub, source {label, url}}], industries {title, sub, source, rows [{label, jobs (thousands), chg (12-month % change)}]} or null, employers {title, sub (say how old the list is), source, rows [{name, what, n}]} or null, notes [{text, source}]}. Use the BLS area pages (labor force, jobs by supersector) where they exist; say "preliminary" where BLS does.

## business.json: jobs (Business page, "Jobs")
{as_of, note, employers [{id, name, kind, open (number the employer's page shows, or null when it cannot be read), as_of, url (where residents see the openings), breakdown [{label, n}], note, source {label, url}}], postings [{id, title, employer, hours, pay (as printed, or null), town, url, more (job description link), seen (the last day the posting was on the employer's page), note, source}], links [{name, what, url}]}. Public employers' own hiring pages only. Titles, hours, pay and links as printed; no descriptions. Drop a posting when it leaves the employer's page.

## costs.json (Cost of living page)
{as_of, area, note, tiles [], groups [], coming [], notYet [], watch []}.
- `tiles`: the By the numbers row, same shape as business.json stats (`value` at most 16 characters, `label`, `note`, `as_of`, `source`, `icon`, `delta`).
- `groups`: [{id, title, note, link {href, label} to the page with more, source (when every row shares one; shown once under the group), rows [{id, label, value (display string), unit, period, change (plain sentence naming what it is compared with), note, as_of (YYYY-MM-DD, the date of the figure), source {label, url}, source2}]}].
- `coming`: [{date (YYYY-MM-DD) or when (words, when no date is announced), title, text, source}], what changes next. Remove items once they pass.
- `notYet`: [{label, text, source}], costs residents would expect that have no figure yet, and why.
- `watch`: [{id, what, cadence, url}], the pages the weekly refresh re-reads.
- Statewide figures say so in the label or note; never present a statewide figure as the town's. Any figure Agorri computed says "Calculated" and from what.

## business.json: stats (Business page, "By the numbers")
Each stat: `value`, `label`, `note`, `as_of`, `source` {label, url}, plus optional visual fields. Every number in these fields must come from the stat's own source.
- `icon`: money, parking, people, building, store, jobs, chart, loan, ship, event, news or map.
- `delta`: {dir "up" or "down", text}, shown with an arrow, e.g. {"dir":"up","text":"67.6% since FY22"}. Always name the period compared.
- `facts`: [{value, label}], small secondary figures from the same source.
- One graphic at most: `spark` {title, points [[x, value, display]], hi (x to highlight; default the last), est [x values that are projected or still filling in], estLabel}; `bars` {title, rows [{label, value, display, hi}]} for a comparison; `split` {parts [{label, value, display}], total, rest (label for the part of the total that is not itemized)}; `meter` {value, max, label} for a share.
- The first stat becomes a wide feature tile when it has a graphic and there are at least three stats.

## record.json: budget.areas (budget area pages, #budget-<slug>)
Every line of "Where the money goes" on Home opens a page with the money (share of the total, change from last year, General Fund support when the line's note gives it), who runs it, and the policies and decisions on Agorri that touch it. Lines without an entry here still get a page: Police and Fire use the chief and oversight from local.json safety, Schools the superintendent and board from schools.json, and related items are matched from the line's name.
Each entry: `dept` (exactly a `departments[].name`), `slug`, `title`, `about` and `aboutSrc`, `head` {name, title, since, note, src}, `board` {name, about, meets, url}, `site`, `policies` [{date, title, summary, url}] (dated, sourced items not already in the meeting record), `match` (a regular expression run against issue titles, Board decision titles, budget drivers, capital projects, ballot measures and paper headlines), `detail` (true to also search decision details), `issues` [issue ids always shown], `bodies` [board_meetings bodies always shown]. Every fact needs a source opened that day.

## construction.json (New construction page, #construction; Layout 8 Home)
{as_of, note, method (shown on the page: how the project list is made), permits, projects}.
- `permits`: {source {label, url}, places [{town, id (the subtown id in a region), estimate (true when the town did not report and the Census Bureau imputed its figures), years [{year, months (months reported; 0 means imputed), one, two, three4, five (new housing units authorized by building permits, by building size), five_bldgs, value (construction cost listed on the permits, in dollars), url (that year's Census file)}]}], missing [{id, town, note}] (towns the Census lists no counts for, said plainly on the page)}. From the Census Bureau Building Permits Survey annual place files. Units are authorized, not built: never say "built".
- `projects`: [{id, town (subtown id in a region), match [addresses exactly as the meeting record writes them], name (optional), address, what (one plain sentence), kind, homes (new homes, a whole number, or null), homesNote, about [words; only hearings whose request mentions one count, for an address with unrelated hearings]}]. New buildings and new homes before the planning, zoning and historic boards, picked from the meeting record.
- The page and email updates (lib/follow.js) read each project's hearings and decisions from record.json by matching `match` (letter case, punctuation and Street/St, Avenue/Ave, Road/Rd style ignored), so a project added once keeps its status current as the record updates. scripts/check.mjs warns when a project matches no meeting.

## State pages (towns.json kind "State"; data/new-hampshire/)
A state is a place like a town, with `"kind": "State"` in towns.json and four files: `record`, `local`, `feeds` and `costs`. A town in the same state shows a zoom button in the top bar that opens the state on the matching page (Cost of living to Cost of living, Budget to State budget, Issues to Being decided, officials to State officials, anything else to Home); the state zooms back in to the town the reader came from. Support and Oppose, the ideas button and the address check work on a state page as on a town: the check accepts any address inside the state (the resident adds the town or ZIP code), and a browser already checked in a live town of that state carries over. The page says the tally is shown there and is not sent to the state; do not write copy that says otherwise until it is.
- `record.json` keeps every top-level key a town has, so the shared code works, with empty lists where a state has nothing (`board_meetings`, `roll_call_votes`, `town.registeredByWard`). The parts the page reads:
  - `issues`: the town issue shape (id, title, topic, status, next, summary, points, keywords, sources, scope "state", related), plus `decides` (who decides, when it is not the Legislature and the governor) and the bill requests on the Legislature's list: `requests` [{n ("2027-1270"), type (HB, SB, HR, CACR...), title (as printed on the list; fix only plain typos), sponsor (prime sponsor), bill? ("HB 123", once it has a number), status? ("withdrawn", or a hearing date and committee)}], `requestsNote`, `requestsSource`. Do not list a request you did not read on the list. `points` name who proposes what, with party and town as the source prints them. Every issue needs at least one source with a url.
  - `council_meetings`: used for decisions by any state body. One entry per body per day: {body ("Legislature", "Executive Council"), date, minutes_url (the report read), attendance {present [], absent []}, headline, decisions [{title, detail, outcome, topic, dollars?, source {label, url}}]}, newest first. A decision opens at `#decision-<date>-<slug of the title>`.
  - `state`: {as_of, lead, control, requests, dates, council, budget, officials, notYet}.
    - `requests`: {count, last, as_of, text, source, source2}: how many bill requests the Legislature's list shows, in one or two sentences.
    - `council`: {next (a sentence on the next Executive Council meeting), nextSource, records [{label, url}] (the Secretary of State's own agenda, results and minutes files, newest first, then the page that lists them all), note}.
    - `control`: {title, rows [{k (office or chamber), v (at most 16 characters), party D/R/I, tag (the word shown: "Republican", "Democrats"), s (one or two sentences), source, source2}], note, noteSource}. When sources disagree on a count, say so in `s`, cite both, and add a line to `notYet`.
    - `dates`: [{date (YYYY-MM-DD), title, text, source, href? (a page on the state, like "#budget")}]. Remove a date once it passes.
    - `budget`: {title, period, short, total (billions, a number), totalLabel, totalNote, change {amount, pct, from, note}, sources_of_money [{label, amount (billions), text, note, calc? (true when Agorri computed it)}] which must add up to `total`, changes [{label, delta (millions, negative for a cut), text, pct}], changesNote, facts [{label, text, source?}], next, source, nextSource}. Never work out a dollar total from a rounded percentage; leave it out and say so in `notYet`. `budget.categories`: {title, year, total (dollars), totalLabel, rows [{label, amount (dollars), text, pct}] which must add up to `total`, note, source}: spending by the state's six categories from TransparentNH. It is one fiscal year on the state's own count, so its note says it does not add up to the two-year figure above.
    - `officials`: {groups [{title, note, noteSource, people [{name, party, office, status, source, source2, elect? (true until the person takes office)}]}], yours, votesNote, notYet []}. Give a party only when a source states it.
    - `notYet`: [{label, text}], what a reader would expect that the page cannot show yet, and why.
  - `officials.council` holds the governor and the two legislative leaders so the shared code has names to index; `about.documents_used` is the number of sources read. `town.registeredVoters` sets the ideas threshold (1%), and `town.votersNote` says which count it is.
- `local.json` is a stub ({as_of, note, notices [], events []}); local notices and events stay on town pages.
- `feeds.json` has an empty `sources` list until the state has official feeds worth merging.
- `costs.json` is the same file a town has (see above), with statewide figures only. Do not copy a town's figure into it.
- Party labels are facts from the source, shown in plain gray tags. No color coding by party.
- Header photo: like a town, a state can carry a `photo` in towns.json (`src` with `{w}` for the width, `alt`, `author`, `license`, `licenseUrl`, `page`, `pos`). The state's Home then opens on that photo with the state name and the date, and credits the photographer. New Hampshire's is the State House dome in Concord, from Wikimedia Commons.
