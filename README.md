# Agorri

Government you can see. A voice they can count.

A static site (one page plus JSON data per town) with two small Cloudflare Pages Functions. Every town runs on the same `index.html`, so a layout change applies to all of them. Live places: Portsmouth (agorri.com/portsmouth), Nashua (agorri.com/nashua), the Mount Washington Valley (agorri.com/mount-washington-valley) and San Francisco (agorri.com/san-francisco, added Nov 4, 2026).
- `/api/feed?town=<id>` merges that town's official feeds (`data/<id>/feeds.json`: city RSS, YouTube, officials on Bluesky, police and fire feeds). Cached 5 minutes per town; the page polls it every 5 minutes.
- `/api/ask` writes short answers for the search bar from the records the page matched. Off until you add an API key.

Data refreshes daily through a scheduled Claude task that follows `UPDATE.md` and pushes to `main`.

## Go live on Cloudflare Pages (about 15 minutes, free)

1. Create a free Cloudflare account at https://dash.cloudflare.com/sign-up.
2. Workers & Pages > Create > Pages > Connect to Git. Pick this repository.
3. Build settings: Framework preset **None**. Build command **blank**. Build output directory **/**. Save and Deploy.
   The site is live at `<project>.pages.dev`, with `/api/feed` working.
4. Domain: in Cloudflare, add the site `agorri.com` (Free plan) and change the nameservers at your registrar to the two Cloudflare gives you. An apex domain on Pages requires this. Then in the Pages project > Custom domains, add `agorri.com` and `www.agorri.com`.
5. Optional, for written answers in search: Settings > Variables and Secrets > add `ANTHROPIC_API_KEY` (Encrypt), then redeploy. Get a key at https://console.anthropic.com and set a monthly spend limit there. Uses Claude Haiku 5.5 (about $0.0004 per question). Set `ANSWER_MODEL` to change models.
6. Optional: add a rate-limiting rule for `/api/ask` under Security if your plan includes one.
7. Talk (resident posts, shared by everyone): Workers & Pages > D1 > Create database named `agorri`. Open it > Console, paste the contents of `migrations/setup-all.sql`, and run it. In the Pages project > Settings > Bindings, add a D1 binding with variable name `DB` pointing to `agorri`, then redeploy. That's enough for residents to post. Optional secrets: `ANTHROPIC_API_KEY` (turns on the AI review; without it posts get rule checks only), `MOD_TOKEN` (a long random string; moderators enter it at agorri.com/<town>#mod), `TALK_SALT` (otherwise a random salt is created once in the database). Until the database is bound, Talk saves posts only in each visitor's own browser.
8. Private testing password (optional; the site has been public since Nov 3, 2026): Settings > Variables and Secrets > add `SITE_PASSWORD` (Encrypt) and `SITE_GATE` = `on`, then redeploy. Every page and API then asks for the password once per device (remembered 30 days) and search engines are told not to index the site. Change the password to sign everyone out; unset `SITE_GATE` to open the site to the public. The gate lives in `functions/_middleware.js`; test it with `node scripts/test-gate.mjs`.

## X (Twitter) posts

X has no free API, so X posts come from a scheduled Apify task (a third-party scraper; against X's terms, so it can stop working without notice). Setup: an Apify account (free plan, $5 a month of credit), a saved task of an X tweet scraper whose search terms cover every handle in the `type: "x"` sources of each town's feeds.json (`from:Handle1 OR from:Handle2 ... within_time:2d`, split across a few search terms), scheduled every few hours. Then add `APIFY_TOKEN` (Secret) and `APIFY_X_TASK` (the task's id) in the Pages project settings. /api/feed reads the task's latest results (cached 10 minutes) and keeps each account's own posts, no replies or reposts. When you add an X account to feeds.json, add its handle to the Apify task too.

## Site feedback

The **Site feedback** button (a plain, slightly smaller item in the main side bar menu, right under Vote, on desktop; a small round button above the tab bar on phones) sends bugs and ideas about Agorri itself to `/api/feedback`. Every item is saved in the database (`site_feedback`, created automatically). To get an email for each one, add two settings in the Pages project (Settings > Variables and Secrets): `RESEND_API_KEY` (Secret; a free key from resend.com, made with the same email you want notified) and `FEEDBACK_TO` (the address to notify). Then redeploy. Moderators with `MOD_TOKEN` can list all feedback with a GET to `/api/feedback`. Test: `node scripts/test-feedback.mjs`.

## Interests and comments

Every item on the site (an issue, an event, a candidate, a park, a post, a news story, a meeting, an official) carries two small controls: a star (**Interest**, one tap to follow, one tap to remove) and a speech bubble (**comments**, which stay attached to that item and open in a panel). The Home box posts ideas and questions only; its **Comments** tab lists what you have commented on, what you follow, and new comments on those. Interests are saved in the visitor's browser. Comments go through Talk (below), so every comment also appears there with its context.

## Places outside New Hampshire (San Francisco)
San Francisco is the first place outside New Hampshire. The page adapts from data: `record.json` town.wardLabel ("District") replaces "Ward" everywhere, `towns.json` state and stateName drive the state comparisons ("vs California") and the lower house's name ("State Assembly" for CA), and `candidates.json` can carry `measures` (local, regional and state ballot measures with Yes and No counts, shown on Vote under the races) and `levelLabels` (San Francisco's county races show as "City and County"). Registered voters by supervisor district and which House and Assembly members cover each district come from the Department of Elections' district Statement of the Vote (dsov.xlsx on sfelections.org). The Board of Supervisors' minutes are PDFs at media.api.sf.gov/documents/bagMMDDYY_minutes.pdf.

## Email updates on starred items
Tap the star on anything (an issue, event, game, meeting, congregation, pantry, business...) and Agorri asks once whether to email you when it changes. Type an email, tap the link in the confirmation email, and from then on every star you add or remove on that device is kept by `/api/follow`. Nothing is sent to an address until its owner taps that link, and stars made before confirming wait on the device, so nobody can sign someone else up for anything. Every email has a "Stop updates on this" link per item and a "Stop all" link (one-click unsubscribe in mail apps too).

Twice a day (`.github/workflows/notify.yml`, about 7 am and 6 pm in New Hampshire) GitHub calls `/api/notify`, which looks each starred item up in the live data and sends one email per person listing: a watched field that changed (date, time, place, status, next step, result, record, service times, minutes posted), a reminder the evening before or the morning of a dated item, and new resident comments on it. The first run after a star only records the item as it is. Past events that drop off the site are forgotten quietly.

Setup (Marc does this, once):
1. In Resend, add the domain agorri.com and add the DNS records it shows in Cloudflare. Until a domain is verified, Resend only delivers to the Resend account's own address, which is fine for testing.
2. In the Pages project settings, add `NOTIFY_FROM` (for example `Agorri <updates@agorri.com>`), `NOTIFY_TOKEN` (Secret; any long random string) and, if not already there, `RESEND_API_KEY` (Secret). Redeploy.
3. In GitHub, Settings > Secrets and variables > Actions, add `NOTIFY_TOKEN` with the same value.
4. Test: Actions tab > "Email updates on starred items" > Run workflow with "dry" ticked shows what would be sent.

The tables (`mail_subscribers`, `mail_devices`, `mail_follows`, `mail_log`) are created automatically; `migrations/0005_mail.sql` has them too. Test: `node scripts/test-follow.mjs`.

## The weekly email, Have your say, and parked rooms (Dec 17, 2026)
**The weekly email is real.** The sign-up at the top of Home (and in the footer, on Schools and on each school's page) goes to `/api/digest`. One confirmation email; nothing is sent to an address until its owner taps the link. Confirming sends the week so far at once. After that, one email every Sunday (`lib/digest.js`): what is being decided this week, what was decided last week, what is still open, anything on the reader's street, their school and the School Board, service notices, and events. Every line links to its source page on the site. A week with nothing in it sends nothing. Street and school are optional and set from the footer line or the manage link in each email; the stop link stops only the weekly email.

It rides on the twice-daily notify workflow (see "Email updates on starred items"; same Resend setup, same secrets). GitHub starts scheduled runs late, sometimes by hours, so the first run on Sunday (New Hampshire time) sends it, and Monday before noon catches a Sunday with no run. `mail_digest.last_sent` keeps it to one a week. `POST /api/notify?digest=1&dry=1` (with the notify token) previews it on any day. Paused towns and state pages have no weekly email. Table: `mail_digest` (`migrations/0011_mail_digest.sql`, also created automatically). Test: `node scripts/test-digest.mjs`.

**The sign-up only shows while the email can really be sent.** Each authorized call to `/api/notify` leaves a `run` row in `mail_log`. `/api/digest` reports `ready: true` only when `RESEND_API_KEY` is set and a run arrived in the last three days, and the page shows the sign-up (Home, footer, Schools) only then. The same switch (`MAILRDY()` in `index.html`) covers email on stars: the "Email me what they decide" button, the prompt on a first star and every line that mentions an email appear only while the run is alive, and `/api/follow` refuses new sign-ups otherwise. Stars still save on the device. So until the four setup steps under "Email updates on starred items" are done (the `NOTIFY_TOKEN` secret in GitHub and Cloudflare, the Resend key and domain), nothing on the site offers the weekly email, and it appears by itself within a page load of the first successful run. As of Dec 17, 2026 the GitHub secret `NOTIFY_TOKEN` was not set: every scheduled run logged "NOTIFY_TOKEN is not set; skipping."

**Have your say** replaces the old "Where do you stand?" card on a decision's page. It shows how to reach the body that decides: the official write-in form, the rules for speaking, where to watch, each with its source. The facts live in the data, not the page: `town.participate` in `record.json` for the council, and `board.participate` on a district in `schools.json` for the School Board. A town without them shows only "Email me what they decide". `scripts/check.mjs` requires an `as_of`, https links, a source on each part, and steps for speaking.

**Support and Oppose are private notes.** They are saved on the device and sent to nobody, and the page says so. No tally is shown. The scan fails if the old promises ("goes to the Council as written comment", "Your first digest arrives") come back.

**Question of the day** shows results only once `Q_MIN` (5) people have answered.

**Parked:** the borrow board and school ride help are hidden behind `PARKED` in `index.html` (`{borrow:true, rides:true}`). The code and the data stay; set a flag to `false` to bring one back.

**Schools** opens with the School Board's budget season (dates from `upcoming`, the open budget decision, how to write and speak) while a budget decision is open.

## Layout numbers, and Layout 3: the decisions board (Dec 17, 2026)

The number in the picker is the layout's place in the `LAYOUTS` list in `index.html`. The `id` in that list is a permanent key: it is what a browser saves (`S.layout`) and what the code and `scripts/scan.mjs` test, so it never changes. On Dec 17 the decisions board came in as Layout 3, the front page moved up to Layout 4, and the rest moved down. Older sections of this README use the numbers of their day; read them through this table.

| Shown as | Key | What it is |
|---|---|---|
| Layout 1 | 1 | The earlier Home |
| Layout 2 | 2 | Section blocks, the card sidebar, a centered frame (the default) |
| Layout 3 | 14 | Decisions board (new) |
| Layout 4 | 11 | Front page (was Layout 11) |
| Layout 5 | 3 | One section per row (was Layout 3) |
| Layout 6 | 4 | At a glance (was Layout 4) |
| Layout 7 | 5 | The next two weeks (was Layout 5) |
| Layout 8 | 6 | Take action (was Layout 6) |
| Layout 9 | 7 | Records first (was Layout 7) |
| Layout 10 | 8 | First visit (was Layout 8) |
| Layout 11 | 9 | Talk first (was Layout 9) |
| Layout 12 | 12 | Headlines |
| Layout 13 | 13 | Broadsheet |
| Layout 14 | 15 | Your page: four questions build the front page (added Dec 18) |

A choice someone saved keeps the same layout under its new number. `?layout=N` takes the number shown in the picker.

**Layout 3** (`pageHome14`, body class `lay3`) is Layout 2's Home with the standard section sidebar and the same centered frame. The decisions Layout 2 keeps in its side panel are on the page, in one list under the greeting (`decBoard`): every issue in `record.json` plus School Board decisions (those `sbInject` adds, and decided ones read straight from `schools.json` when their `status` starts with Decided, Approved, Adopted, In effect, Did not pass and the like).

The list is one panel of rows (`dbRow`), reworked the same day from a grid of cards to cut the noise. A row is the title, one line under it (the next step when the record has one, with its date in bold, otherwise the topic), where it stands, and a star to follow it. The whole row opens the decision. Hearings and votes carry the one colored status; every other status is gray. Two small filters and nothing else: who decides (All, City or Town, Schools) and Open or Decided. No counts on the filters. Five rows show; "Show all N" opens the rest in place. A filter click redraws only the list.

## Layout 14: Your page (Dec 18, 2026)

A trial layout (key 15, `pageHome15`): a front page built from four short questions and then shaped, lightly, by what the visitor does. All of it lives in the browser (`S.fy`); nothing in this feature is sent to Agorri.

**The questions** (`fyQuiz`) sit in a card at the top of Home, one at a time. Nothing is asked before the page shows, and every question can be skipped.
1. What do you care about most? Eight topics (`FY_TOPICS`).
2. Which of these fit you? Owns, rents, kids in school, runs a business, commutes (`FY_WHO`). Each one adds weight to a few topics.
3. Where do you live? Ward (where the town has wards) and street.
4. What do you want to see first? Decisions, this week, news, or money.

**The page.**
- **Your page bar** (`fyBar`): the picks, a Mine / Everyone's switch, Edit, and anything turned down, each with a way back.
- **For you** (`fyForYou`): one list of rows drawn from open decisions and from what is on today and this week. Every row says why it is there: "You picked Schools", "You own a home", "On your street", "In Ward 2", "You follow this", "You keep opening Parks".
- **Always shown:** weather alerts, Election Day, and anything with a hearing or vote in the next 7 days lead the list whatever was picked or turned down. With no answers yet the list holds only these, under "Don't miss this week".
- **Four sections** in the visitor's order (`fyOrder`): the one they asked for first, then the rest. The decisions list puts matching decisions first (`DB_RANK`); the money rows lead with what fits an owner, renter or business.
- **Less of this:** the x in a section's header folds it to one line at the foot of the page ("Show again"). The x on a For you row takes that row off the list; when the row was a guess (from a situation or from what was opened) it turns that topic down instead.

**Weights.** A picked topic counts 10. A situation counts 2 to 5. What someone opens, stars or likes counts half a point per open, 4 at most, and only after three opens; it can also move one of the other three sections up. The street counts 30 (6 for a show at a venue on it) and the ward 12. Learning runs only on this layout. Edit shows what has been learned, with "Forget it", "Stop learning from what I open" and "Start over".

**Limits.** It is one browser: answers do not follow someone to another device. Topics are matched by words in titles and summaries, so a row can be filed under the wrong topic. Local news is not sorted by topic. Nothing is counted on the server, so Agorri does not yet know what residents pick.

## Business page (Dec 17, 2026)

Business opens with a header of four counts (openings and closings reported, events at local businesses this week, jobs posted, cases before the boards), each a jump link. Below: opening, closing and changing hands as one grid of cards, newest first; **At local businesses**, the events in `local.json` that carry `"biz": true`, for the next three weeks; **Who is hiring**, postings by local employers first (`business.json` `jobs.postings`, each read from the employer's own page, with `seen`), then public employers; then news, the economy, businesses for sale, cases, notices and how-to. A section with nothing in it is left out.

## The default Home is Layout 2 (Dec 17, 2026)

A visitor who has not picked a layout gets Layout 2 (section blocks, the card sidebar, a centered frame). It is one constant, `LAYOUT_DEF` in `index.html`. A layout someone already picked is kept in their browser, and `?layout=1` still opens any layout by the number the picker shows. `scripts/scan.mjs` scans every page under the default and renders Layout 1's Home separately.

## Home: the daily layout

**Nov 2026 Home (v40):** Home now leads with **Up for a vote: weigh in** (the three issues most worth weighing in on: anything on an agenda in the next 30 days first, then recently updated and most-discussed, each with Support / Oppose, where it stands and a Context link), **What <town> is talking about** (the most-discussed Talk threads from the last two weeks, then the most-debated issues, then the next meeting's agenda items), and **<town> by the numbers** (budget, police and fire, median home sale as large cards). Then the day's question and idea box, Today and coming up (moved to the top when an election is within two days), Your stuff, local news. The previous Home is at `#home-v39`.

Nov 2026 Home (v41): Home opens on the town photo with the greeting and date, then a compact Today and coming up strip (each card has a tinted, icon-backed header; chips filter the strip to Today, City and roads, Events, Sports or Business, and a chip only shows when it has something behind it). Then the day's question with the idea box, then a social wall of what the town is talking about (issues up for a vote with Support and Oppose, resident posts, official posts, local news and Because of residents updates, filterable by type), Your stuff when there is any, and a quiet row of icon doors to the sidebar's sections (Budget and Home prices show their headline figure). The v40 Home stays at #home-v40.

Nov 3, 2026: a Featured slot under the town band (data/<town>/featured.json): on Election Day the ballot for your ward with a comment bar on the election and on each race, and the results the morning after. Comments now sit on every item people would discuss: issues, ideas, meetings and each decision, official posts, news, events, businesses, parks items, officials, candidates and races, the budget, school districts, games, the housing market, the day's question, and the Featured item. Threads read in order: first comment first, replies nested under the comment they answer with an inline Reply box, and the box for a new comment at the end. Every post, comment and reply goes through the same AI review, flags and moderator queue. The bell carries replies and support on your posts, new comments on items you marked Interest, moderation decisions, and (for moderators) the queue count, besides agenda matches.

Nov 3, 2026, candidates: tapping a candidate's name opens a profile (#candidate-<id>): an AI summary written only from sourced positions and never using ideological labels, every position from the candidate's Citizens Count profile grouped by topic with For, Against and Other chips and filters, recent votes for incumbents, experience and education, a note when the published record conflicts, the rest of the race, and comments. Rules for the data are in UPDATE.md.

Home opens with **What should <town> do?**: one agree / disagree / pass statement from `data/<town>/questions.json` (results shown after you answer; answers go to `/api/question` and the `q_answers` table, created automatically; address-checked answers are counted separately) above the idea box, then the key-number tiles (they lead to Safety, Budget, Housing and Social), **Today and coming up** (a swipeable row of cards led by a featured Election card while a vote is within 45 days, then weather alerts from api.weather.gov, today and tomorrow's city notices, events, openings and closings, then the next meetings and events), **Your stuff** (your ideas with the supporters still needed, replies to you, starred issues on an agenda in the next three weeks, new comments on what you follow; hidden when empty), and short previews of local news, what the city is deciding (with the latest meeting) and what residents are saying. Items, news and nav tabs show **New** for anything changed since your previous visit (kept in the browser). The previous Home is still at `#home-classic`, and the whole site before this change is saved on the branch `saved/layout-2026-10-30`. Test: `node scripts/test-question.mjs`.

## The map (Dec 14, 2026)

`#map` puts everything on the site with a street address on one map: cases before the boards (next 30 days) and decided lately (last 60, off by default), new construction, home sales (last 90 days), schools, parks, police and fire stations, and the next two weeks' events at a venue with a street address. Each kind has its own color and icon, chips turn kinds on and off, and every point is also listed under the map, with the addresses not placed yet. Every Home layout has a "This week on the map" card (this week's hearings, events and construction hearings) that opens the Map page; it stays hidden until there is something to show. Points come from `data/<town>/geo.json`, written by `scripts/geocode.mjs` with the U.S. Census Bureau's batch geocoder (free, no key) and run every morning by `.github/workflows/geocode.yml` (or by hand from the Actions tab): only new addresses are looked up, and a miss is retried after 14 days. Leaflet 1.9.4 is served from `vendor/leaflet` (BSD-2-Clause); map tiles come from OpenStreetMap, whose tile policy covers light use. A busier site should move to a tile provider with a key.

## Layout 13: Broadsheet (Dec 14, 2026)

A civic front page in the style of a broadsheet: a white page, ink and 1px hairlines, Newsreader headlines, DM Sans text and IBM Plex Mono for dates and numbers (both fonts self-hosted in `fonts/`, SIL Open Font License). The sidebar and tab bar stay the same; only Home changes. In the layout menu as Layout 13, or `agorri.com/<town>?layout=13`. The default for new visitors is unchanged.
- **Status strip:** the date, a countdown to the governing body's next meeting, and the first road, parking, closure or utility alert.
- **The lead:** the first decision in the same order Layout 11 uses (up for a vote, then hearings, pilots, reviews). A fact strip shows where it stands, the next step with its date, and a cost only when the issue carries one (`cost` in record.json, see the data guide).
- **Anchored poll** (`/api/poll`, table `poll_votes`, created automatically): Support or Oppose on the lead. Anyone can answer; an address-checked resident's answer also counts under Verified residents, with their ward. Results show after you answer, as Verified residents vs All readers, with a Ward breakdown that opens. Nothing small is ever sent: a split shows from 25 answers, a ward's from 10 verified answers, and a ward stays hidden whenever it could be worked out by subtracting the others. Answers given before the address check are upgraded when it succeeds. Test: `node scripts/test-poll.mjs`.
- **Wards:** a place with `"wards"` in towns.json (Portsmouth: 5) gets the ward from the Census Bureau's 2020 voting districts during the address check (`lib/address.js` wardOf). Only the ward number is kept (`talk_residents.ward`, added automatically). Residents checked before Dec 14 have no ward until they check their address once more ("Add my ward").
- **Two-step check on this layout:** step 1 finds the address and ward without saving anything (`/api/verify` with `preview: true`); step 2 takes the public username and, optionally, an email that gets the usual confirmation link for alerts. The header button reads "Verified · Ward X". Other layouts keep the one-step check.
- **Rail:** operational and road alerts, upcoming public hearings and meetings with a "+ Alert" toggle (a star on the meeting; with email updates on, it emails changes and a reminder the day before, and it asks for an email when updates are off), the navy verified-resident card, and the map card.
- **Town Square:** the tracked decisions and residents' own ideas and questions, newest activity first, with topic chips (Housing, Traffic, Schools, Budget; a chip shows only when it has something). Counts show only from five comments. A card opens its discussion in a drawer on the right; reading is open, replying needs the address check.
- **Your priorities** (Dec 15): a bar under the masthead lets a resident pick topics (Schools, Housing, Traffic and parking, Budget and taxes, Safety, Parks and recreation, Water and utilities, Historic preservation, Business), their ward and street, and what to show first (decisions, alerts, meetings and hearings, Town Square). A My view / Everything toggle reorders the page around the picks: matching decisions lead, matching alerts, meetings and discussions move up with a "For you" or "On your street" mark, board cases on their street appear under "Near you", their ward opens first in poll results, and the chosen kinds of sections come first. Nothing is hidden. Picks live only in the browser (`S.p13`); the street is never sent to Agorri.
- Not built: SMS and postcard or voter-roll verification, street autocomplete, and a weekly civic briefing (the Sunday digest form stores nothing, so it is hidden on this layout as on 8 and 9).

## Layout 12: Headlines (Dec 14, 2026)

A front page of the news and what people are talking about. Headlines come from each town's news feeds (`feeds.json` sources tagged `news`: Portsmouth Patch and Seacoast Current for Portsmouth, Nashua Patch, The Conway Daily Sun, Mission Local and The San Francisco Standard), with the curated list in `local.json` until they load. "Talked about this week" is Reddit's top posts of the week (source type `reddit`: r/PortsmouthNH, r/nashua, r/sanfrancisco, and r/newhampshire filtered to the town with `only`) and Bluesky posts that mention the town (`bsky-search`), tagged `social` and ranked by upvotes or likes plus comments. Adult, pinned and removed posts and a short list of slurs are left out, and the column says the posts are not checked by Agorri. Then the week's meeting hooks and the newest from the city. Optional secrets: `REDDIT_CLIENT_ID` and `REDDIT_CLIENT_SECRET` (a Reddit "script" app; without them the function reads Reddit's public JSON, which Reddit may refuse from cloud servers), and `BSKY_HANDLE` with `BSKY_APP_PASSWORD` (a Bluesky app password, for when Bluesky's public search is refused). A source that fails shows up in `/api/feed`'s `errors` list and the column falls back to the city's posts.

## Schools, one page per school (Dec 17, 2026)

The Schools page opens with a drawn summary (schools by level, the school budget, its share of a tax bill, open decisions, the next board meeting), then what is being decided, the dates ahead, and every school. Each school has its own page (`#school-<slug>`): its budget lines where the budget papers give them building by building, what is coming up at the school, the School Board meetings and open decisions that affect it, and a way back out to the whole district. A map pin for a school opens that page.

School Board decisions sit with the town's. A district issue marked `"open": true` in `schools.json` becomes an issue at load (`sbInject` in `index.html`): it gets an `#issue-sb-…` page, Support and Oppose, and a place in every list of what is being decided. One marked `"issue": "<id>"` points at an issue already in the record. Board and committee meetings in a district's `upcoming` join the meeting lists (`upMeets`), so they show under Next civic dates and on the decision calendar. `lib/follow.js` knows both, so stars on them can email updates.

**Help getting to school (beta, not open yet).** The card on the Schools page and on each school's page explains how it will work: a family applies for one school, proves a student is enrolled there this year, and the school approves them before anyone is matched. None of that is built. Tapping Apply only counts interest (`functions/api/interest.js`, table `interest_taps`: a salted hash of the browser and of the network address, the school, and whether they opened the card or tapped Apply; no name, email or address). With the moderator key entered at `#mod`, the counts show on the card, on each school's page and on `#mod` under Beta features. The older vouch-based carpool below is still reachable at `#carpool` for families already in it, but the Schools page no longer offers it to new families.

## Home sales, the map, budget lines and notifications (Dec 17, 2026)

- **A page per sale** (`#sale-<slug>`): price, beds and baths, square feet, price per square foot, where the price sits among the other recent sales listed (each dot opens that sale), sales nearby, and an estimated tax bill at the current rate. A sale has no like, star or comment bar: it is a neighbor's house, not a thread.
- **The map's Details link opens the exact thing**: a sale's page, a school's page, a board meeting, or the Parks or New construction page scrolled to that park or project (`#park-<id>`, `#project-<id>`).
- **A budget line, opened up** (`#budget-<slug>`): where its money goes and what changed from last year, drawn from `budget.areas[].breakdown` and `.change` in `record.json`, with whatever the papers do not split shown as one "not itemized" bar. The Schools line also lists the building-by-building lines, each opening that school's page. Every budget page lists the budget votes, hearings and work sessions still ahead.
- **Notifications** (`#notifications`, the bell): a reply to you or anyone else posting where you posted, support for your posts and moderation decisions, new comments on things you starred and changes to them in the record (the star keeps what the record said, and a later load compares), and a decision you weighed in on reaching an agenda. They live in the browser; nobody else sees them.
- Every section page opens with something drawn: a By the numbers strip (now also on Events, Faith, Ideas, Officials, Your representatives and Officials' posts), or its own header (Schools, a school, a sale, the borrow board, notifications).

## Public tenders, and government buildings and land on the map (Dec 17, 2026)

**Public tenders** (`#tenders`, `data/<town>/tenders.json`): every bid, request for proposals or qualifications and surplus auction on the town's own procurement page. Open ones lead with their deadline; past ones say how they ended (awarded, no responses, being evaluated) and link to the documents and the bid tabulation the town posts. A Public tenders card sits directly under Upcoming budget decisions on the Budget page, at the same size, and on the Schools, Police and Fire budget pages for their own tenders. A school's page lists the tenders that name it. Tenders can be starred and commented on like anything else (`tender` is a reference type in `lib/follow.js`, `/api/likes` and `/api/talk`). A winner and an amount show only when `award` carries a source.

**Government buildings and land** (the Map page, off until switched on): pins for the buildings in `data/<town>/gov.json` plus the schools, stations, parks and community centers already on the map, and shaded areas for public land. The land is not stored: when the option is switched on, the page asks the state's Conservation and Public Lands layer (NH GRANIT, `gov.land.service`) for land a city or town, the state, a federal agency or another public body owns outright, inside the town's map area, and colors it by owner. It covers land of two acres or more that is public or protected, so ordinary city-owned lots such as parking lots are not in it. New Hampshire towns only.

## School carpool (Schools, beta, Dec 14, 2026)

Parents and guardians at the same school share drop-offs and pickups (`#carpool`, with a card on the Schools page). Members only. To ask to join, a resident checks their address, confirms an email, picks their child's school from the town's own `schools.json`, and attests to five things: a child enrolled there this year, a valid driver's license and an insured car, the car seat or booster each child needs, no money, and that Agorri checks none of the documents. A family is approved by two vouches from approved member families at that school; an admin approves the first families at a school with nobody yet (enter the Talk moderator key, `MOD_TOKEN`, at `#mod`, then open `#carpool`: an "Admin: families" list appears). Members see each other as first name and last initial with an optional neighborhood. Only the last initial is ever stored, and nothing about any child is collected. Members post rides (drop-off or pickup, days, time, seats) and message each other about them by email through Agorri (`lib/relay.js`, the same relay as the borrow board). Two reports from members pause a membership until an admin reinstates or removes it. A pending family gets a vouch link (`#carpool-vouch-<id>`) to send to parents they know. Server: `functions/api/carpool.js`; tables `pool_*` are created automatically (`migrations/0008_carpool.sql`). Test: `node scripts/test-carpool.mjs`.

## Borrow your neighbor's ___ (Local, beta, Dec 14, 2026)

A lending board (`#borrow`, with a card on the Local page): residents list things neighbors can borrow, post requests, and ask for one item at a time. Since Dec 17, 2026, something to lend needs a photo (shrunk in the browser to under 450 KB, kept in D1 `borrow_photos`, served by `GET /api/borrow?photo=<id>`, looked at by the AI review when `ANTHROPIC_API_KEY` is set, and deleted when the listing closes), a short description, and the days and hours it can be picked up. "Ask to borrow" sends the lender a message about that item with when it is wanted; the message is not kept, but who asked and when is (`borrow_reqs`), so the lender can mark the item lent to that person and later returned (`borrow_loans`). A lender can report a loan as not returned once it is past its due date, or two days after it went out. That is never public: the borrower gets an email with the lender as reply-to, a later lender they ask sees a one-line neutral note, and open reports from two different lenders pause that person's borrow requests until a lender marks the item returned or an admin clears the report (moderator key, `#borrow` or `#mod`). The original rules follow. Free, between neighbors: no money, sales, rentals or services (Talk's "Buy, sell, free" is for those). Posting and messaging need an address-checked resident (`/api/verify`) and a confirmed email (the same confirmation email updates use, worded for the board). Neighbors answer by email through Agorri (`functions/api/borrow.js`, `lib/relay.js`): a message goes to the poster with the sender's email as reply-to, so nobody's email is on the page and each side sees the other's only once the poster replies. Only a log row is kept, never the message. The rules, enforced on the server: no phone numbers, emails or links in listings, no prices; 3 listings a day and 6 open at once per resident; one message per listing per neighbor and 8 a day; each email has links to close the listing and to stop that sender; three reports hide a listing until a person looks; listings close after 30 days. Tables `borrow_items`, `borrow_log`, `borrow_blocks` are created automatically (`migrations/0007_borrow.sql`). Test: `node scripts/test-borrow.mjs`.

## Most viewed this week, and the box for other sites (Dec 6, 2026)

**Most viewed this week** (Home, Layout 7) lists the record pages opened most in the last 7 days: issues, decisions and meetings. Opening one of those pages sends one count to `/api/views` (`functions/api/views.js`, tables `view_counts` and `view_seen`, created automatically; `migrations/0006_views.sql` has them too). The rules, all enforced on the server: one count per browser per record per day; at most 5 counts on one record from one network address in a day; 150 counts per browser per day; known crawlers are not counted. Browser ids and addresses are kept only as salted hashes, and the per-browser rows are dropped after the day ends. Notices are not counted because they open another site. The block stays hidden until 3 records have been opened that week, and it shows the order without numbers until the top record reaches 25 opens (`MV_MIN` and `MV_NUM` in `index.html`). One town inside a region keeps its own list. Test: `node scripts/test-views.mjs`.

**Add to your site** (`#embed`, linked from the footer of every page) gives any local website a copy-and-paste box: `embed.html?town=<id>&show=decisions|deciding|notices|viewed&n=3..10`, plus `place=<id>` for one town inside a region and `theme=light|dark`. The box reads the same public files the site reads, sets no cookies, counts nothing, shows the "as of" date of its records, and links every item to the full record (`#decision-...`, `#issue-...`) or, for notices, to the source. A link from the box can carry `?place=<id>` so a region opens on the right town. `show=viewed` falls back to the latest decisions until 3 records have been opened that week. The page scan (`scripts/scan.mjs`) renders the box for every live town and every kind of list.

## One page frame (Dec 6, 2026)

The top bar and every page share one column: 1100px wide on a large screen (`--frame` in `index.html`), narrower only when the screen is. Before this, section pages were 672px, Home was 852px or 1180px depending on the layout, and the top bar was 1044px. Text lines are capped at a readable length (`max-width:84ch`) inside the wider column, while grids, tiles, cards and rows use the full width. Cost of living groups sit two across from 1260px, and a group with three or more figures takes the whole row. The page scan fails if any page's column is out of line with the top bar or runs off the side.

## Event previews and the Events page (Dec 7, 2026)

Every event view now carries a short preview of what the thing is. The Today and coming up cards and the Local "Going on" rows show an event's `about` line or a notice's `detail`. **Events and calendar** (`#events`) is a grid of cards with two filters: When (today, this weekend, the next 7 or 30 days, each with a count) and What (things to do, meetings and hearings, notices). A meeting's known agenda items sit on that meeting's card instead of one row each, and a notice that repeats an event is left out. A notice sits on its last day (`until`), because `date` is sometimes the day it was posted. Previews are text only: no images are pulled from event pages.

## Layout 11: the front page (Dec 10, 2026)

One more layout in the Home menu, built from a design brief for a restrained civic front page. It changes the frame as well as Home. One 64px header replaces the top bar, the sidebar and the phone tab bar: Agorri, the town button, five links (Issues, Records, Talk, Around Town, Vote), the Sunday digest button, search, then the layout menu, notifications and Verify. Under 1100px the links fold into a menu button. Records opens a menu and has its own page (`#records`); a page inside a group gets a chip row for its siblings. Headlines are set in Newsreader and everything else in Inter, both served from `/fonts` under the SIL Open Font License (license files beside them). Site feedback is only in the footer, next to About Agorri and Methodology (`#about`, new, and it works on every layout).

Home has three lanes, and no item sits in two of them:

- **Decisions** (left). The lead card is the issue today's question is about, and the question sits inside the card after the summary: Agree, Disagree, Pass. Answering asks for the address check first, then offers "Add a short note to the Talk thread". A count shows only at ten or more address-checked answers; under that the card says what the check is for. Up to four more decisions follow, with no poll. When no question is tied to a tracked issue, the first issue leads with Support and Oppose.
- **Alerts and dates** (right rail; on a phone the alerts are a closed bar above the decisions). At most three road, parking, closure and utility notices plus any weather alert, then the next five public meetings, then the Sunday digest.
- **Around Town** (bottom, under four record cards). At most six rows from events, community notices and the local paper: only items in the town, no personnel or promotional headlines, at most two rows from one source.

Status badges are read from the record's own `status` and `next` lines and only say what those say plainly. Up for a vote and Public hearing need a named date that has not passed. Adopted, Approved and Defeated (with the tally when the record gives one) need a status that does not mix outcomes. Pilot active, Early study and In review come from the opening words of the status. Anything else keeps the record's own opening words, or In progress when those run long. An issue can set `stage` and `tally` to say it outright (see `docs/DATA_GUIDE.md`).

Nothing on the page is a placeholder: no made-up counts, no empty-state lines, no box to post in. State pages keep their own layout. `scripts/scan.mjs` checks the header, the lanes, every limit above, the pages behind the five links, the fold on Portsmouth at 1440 by 900 and at 390 by 844, and that switching layouts puts the top bar back.

Known gap: the Sunday digest form is the one the footer already had. It marks this browser as subscribed and stores no address, so nothing is sent yet. The digest needs a list, a confirmation email and a weekly send before the button is promoted on the live site.

## Your tax bill from your own address

The tax bill card on Budget and taxes asks for a street address and uses the city assessor's value for that home (`/api/assessment`). The address typed for the address check does the same automatically. Sources are each town's public assessing database, set in `towns.json` under `assessor`: Portsmouth's Vision Government Solutions site and Nashua's Patriot Properties site. Only the location, assessed value and land use come back (never owner names), the address is not stored, and answers are cached for a day. When several units share an address (condos), the visitor picks theirs. The estimate is assessed value times the tax rate in `record.json`, before exemptions and credits. Test: `node scripts/test-assessment.mjs`.

## Places made of several towns

Any `towns.json` entry with `subtowns` is a place made of several towns (the Mount Washington Valley is the first). Visitors see every town together until they pick one: issues, meetings, officials and recorded votes from all the town records are combined and labeled with their town, the budget tile and Budget page add up the town operating budgets and show them side by side, the ballot lists every race (saying which towns vote in it), and Schools lists every district. Picking a town in the "Your town" bar switches to that town's own record, budget, tax bill and ballot; "All towns" goes back. Each subtown needs `files.records[<id>]`; a village (`of`) uses its town's record and is left out of the totals. A new grouping only needs a towns.json entry and the per-town record files. Money is added up only from towns that publish a figure, and a total is never compared with last year unless every town has both years.

## Talk, and Parks and public works

Talk is one tab with two views: **Residents** (ideas, debates and comments, `#talk`) and **Officials' posts** (the official-account feed, `#social`). Parks and public works (`#parks`) puts roads, parking, transit, trash and water next to parks: current and upcoming `local.json` notices of those kinds (or whose title is about them), issues on infrastructure, transportation, utilities or parks, and recent official posts about that work, then the parks content from `parks.json`.

## Sports and Faith communities

`data/<town>/sports.json` turns on the Sports tab: each high school's teams with records, recent results and upcoming games, teams to follow, youth and adult leagues, venues and sports news. Student athletes are never named. `data/<town>/faith.json` turns on Faith communities (a section on Local and its own page, `#faith`): every place of worship found, by tradition and not ranked, with service times, community meals and pantries, and public events. Faith events and upcoming games are added to the Events page and the Home carousel. In a region, every item carries a `town` so the town picker filters it.

## Buy and sell

`data/<town>/market.json` turns on Buy and sell: a block on Local with the next few sales and auctions, and the full page at `#market` (no sidebar tab of its own). It covers the town and its surrounding area (`area`, `areaTowns`; for Portsmouth, the Greater Portsmouth towns plus Kittery and York) and holds only what the sources allow: each town's own surplus sales and auctions (`surplus`, filled by the daily refresh from ingest items with `kind: "market"`), library, school and yard sales and auction-house dates (`sales`), the pages the refresh watches for them (`watch`), and link cards (`links`) to where people buy and sell around the town. Craigslist, Facebook Marketplace and OfferUp are link cards only: none of them publishes a feed and all three forbid automated copying, so the site never fetches them. The "For sale nearby" block comes from eBay's public Browse API (`functions/api/market.js`), pinned to the town's `zip` and `radius` and to listings offering local pickup. It needs two secrets in Cloudflare (Workers & Pages > agorri > Settings > Variables and secrets): `EBAY_CLIENT_ID` and `EBAY_CLIENT_SECRET`, from a free production keyset at developer.ebay.com. Without them the block says nearby listings are not switched on and the rest of the tab works. Responses are cached 10 minutes per town and search at the edge, and `/api/market?town=<id>&q=<words>` is what the search box calls.

## Business, Parks and Vote

Three optional data files per town turn on three tabs: `data/<town>/business.json` (organizations, City Hall offices, how-to guides, business notices, programs, businesses for sale as reported by local news with link cards to the listing sites, keywords that pick business stories out of the paper's headlines), `data/<town>/parks.json` (department, facilities, programs, projects, seasonal notes) and `data/<town>/candidates.json` (every race and candidate on the next ballot, with positions in the candidate's own words and a source for each). A town without a file simply has no tab. Live sources tagged `business` or `parks` in `feeds.json` show on those tabs instead of the social scroll; feed sources carry `level` (City, County, State, Federal) and `kind` (official or candidate) so the social scroll can show local officials first and candidates on their own.

## Talk: one store for everything residents post
Ideas, questions, debate arguments (for or against an issue), comments, replies and neighbor posts all live in one table (`talk_items`), each tagged with what it is about: the town, an issue, a meeting, an official post or a news story. The Talk page, issue debates, meeting threads, the ideas forum and Home all read and write this same store.
- **Address check before posting.** Posting and commenting need a check that the resident's address is inside the town (`/api/verify`, U.S. Census Bureau geocoder). Honor system for now; only a salted hash of the matched address is kept, at most 4 accounts per address, usernames unique per town. Reading, supporting and flagging are open to everyone. Upgrade path: mailed codes.
- **AI review of every post** (`lib/moderation.js` holds the house rules; change a category's action there). Restrict: hate or slurs, threats, harassment of private people, personal information, sexual content, spam. Sent to a person: campaigning, off-topic national politics, unsupported accusations, possibly false claims. Nudge (author can edit, take a suggested rewrite, or post anyway): hostile tone. Rules are about conduct, never viewpoint.
- **Flags** carry a reason and trigger another AI review: clear violations come down, grey areas stay up and go to a person, and three flags on a post the AI allowed also go to a person. Flags alone never hide a post while AI review is on.
- **Review queue** at `#mod` for moderators (MOD_TOKEN): held posts, appeals, flagged posts and AI takedowns, with Approve or Remove and a note to the author. Every AI and human decision is logged in `talk_modlog`.
- Authors can always ask a person to review a blocked or removed post. Automatic checks also block phone numbers, emails, more than two links, and more than 5 posts in 10 minutes.
- Without `ANTHROPIC_API_KEY`, posts go live after the rule checks and three flags hide a post until a person reviews it.

## Talk, Business and Vote layout (Nov 3, 2026)

Talk shows residents' posts and, below them, what officials are posting (the live social feed; `#social` still opens every account). Business carries the housing market block (median price, homes sold, days on market, over asking, with the Seacoast summary); Local no longer does. "Where to vote" links to `#where`, the Vote page opened at the polling places, and on Election Day the polling places sit at the top of Vote.

## By the numbers on every section

Every sidebar section (Local, Business, Parks and public works, Schools, Sports, Issues, Talk, Safety, Vote) opens with a By the numbers strip of up to four short figures, with a small graphic where the data has a shape: bars by day for anything on a calendar, a split bar for a mix, a meter for a share. The figures are computed in the page (`NB` in index.html) from the same data the section shows, so they update with every refresh and can never disagree with the page under them. The Buy and sell page (`#market`, reached from Local) has one too. Business also shows its sourced `stats` from business.json. `scripts/scan.mjs` fails if a section is missing its strip, the strip is not at the top, a value is too long for a tile, or a strip's first figure disagrees with the list under it.

## Checks on every update

Two scripts guard consistency and both run in GitHub Actions on every push (`.github/workflows/check.yml`). `node scripts/check.mjs` validates every live town's data files: required fields, newest-first order, sources on every item, no em dashes, and freshness (record, events, paper, safety, sports, local, business, parks, schools, market, each within its limit; sports records for every team on the same date; Home tile stats short enough to read). Freshness warns on a code push and fails with `--strict` (the daily refresh). `node scripts/scan.mjs` renders every page of every live town in headless Chromium and fails on a JavaScript error, leaked code or placeholders in the text, a link to a page that does not exist, a nearly empty page, Home disagreeing with a tab page, or "the city" on a town's page. Needs Playwright (`npm i playwright && npx playwright install chromium`).

## Files
- `index.html`: the whole site.
- `data/<town>/record.json` (meetings, votes, officials, budget), `local.json` (events, notices, housing, businesses, police and fire, social accounts), `beyond.json` (county, state, federal), `feeds.json` (live feed sources).
- `towns.json`: town and state registry. A place with `"kind": "State"` (New Hampshire, `data/new-hampshire/`) is a state page: what the state is deciding, the state budget, state officials and statewide costs. Every live town in that state gets a zoom button in the top bar that opens the state on the matching page, and the state zooms back in (see "State pages" in `docs/DATA_GUIDE.md`). To add a town: add its four files in `data/<id>/`, an entry with `"status": "live"`, and `/<id> / 200` in `_redirects` (rewriting to `/index.html` makes Cloudflare redirect to the home page).
- `_redirects`: serves the page at `/portsmouth`, `/nashua`, `/new-hampshire`, etc.
- `docs/DATA_GUIDE.md`: field definitions. `UPDATE.md`: the daily refresh runbook.
- `scripts/check.mjs`: validates the data before a push. `scripts/test-feed.mjs` and `scripts/test-talk.mjs`: offline tests for the feed and Talk functions.
- `functions/api/talk.js`, `functions/api/verify.js`, `lib/moderation.js`, `lib/address.js` and `migrations/`: Talk, moderation and the address check. `functions/api/borrow.js`, `functions/api/carpool.js` and `lib/relay.js`: the borrow board, the school carpool, and messages between residents by email.

Run locally: `npx wrangler pages dev .` (runs the functions too).
