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

## Home: the daily layout

**Nov 2026 Home (v40):** Home now leads with **Up for a vote: weigh in** (the three issues most worth weighing in on: anything on an agenda in the next 30 days first, then recently updated and most-discussed, each with Support / Oppose, where it stands and a Context link), **What <town> is talking about** (the most-discussed Talk threads from the last two weeks, then the most-debated issues, then the next meeting's agenda items), and **<town> by the numbers** (budget, police and fire, median home sale as large cards). Then the day's question and idea box, Today and coming up (moved to the top when an election is within two days), Your stuff, local news. The previous Home is at `#home-v39`.

Nov 2026 Home (v41): Home opens on the town photo with the greeting and date, then a compact Today and coming up strip (each card has a tinted, icon-backed header; chips filter the strip to Today, City and roads, Events, Sports or Business, and a chip only shows when it has something behind it). Then the day's question with the idea box, then a social wall of what the town is talking about (issues up for a vote with Support and Oppose, resident posts, official posts, local news and Because of residents updates, filterable by type), Your stuff when there is any, and a quiet row of icon doors to the sidebar's sections (Budget and Home prices show their headline figure). The v40 Home stays at #home-v40.

Nov 3, 2026: a Featured slot under the town band (data/<town>/featured.json): on Election Day the ballot for your ward with a comment bar on the election and on each race, and the results the morning after. Comments now sit on every item people would discuss: issues, ideas, meetings and each decision, official posts, news, events, businesses, parks items, officials, candidates and races, the budget, school districts, games, the housing market, the day's question, and the Featured item. Threads read in order: first comment first, replies nested under the comment they answer with an inline Reply box, and the box for a new comment at the end. Every post, comment and reply goes through the same AI review, flags and moderator queue. The bell carries replies and support on your posts, new comments on items you marked Interest, moderation decisions, and (for moderators) the queue count, besides agenda matches.

Nov 3, 2026, candidates: tapping a candidate's name opens a profile (#candidate-<id>): an AI summary written only from sourced positions and never using ideological labels, every position from the candidate's Citizens Count profile grouped by topic with For, Against and Other chips and filters, recent votes for incumbents, experience and education, a note when the published record conflicts, the rest of the race, and comments. Rules for the data are in UPDATE.md.

Home opens with **What should <town> do?**: one agree / disagree / pass statement from `data/<town>/questions.json` (results shown after you answer; answers go to `/api/question` and the `q_answers` table, created automatically; address-checked answers are counted separately) above the idea box, then the key-number tiles (they lead to Safety, Budget, Housing and Social), **Today and coming up** (a swipeable row of cards led by a featured Election card while a vote is within 45 days, then weather alerts from api.weather.gov, today and tomorrow's city notices, events, openings and closings, then the next meetings and events), **Your stuff** (your ideas with the supporters still needed, replies to you, starred issues on an agenda in the next three weeks, new comments on what you follow; hidden when empty), and short previews of local news, what the city is deciding (with the latest meeting) and what residents are saying. Items, news and nav tabs show **New** for anything changed since your previous visit (kept in the browser). The previous Home is still at `#home-classic`, and the whole site before this change is saved on the branch `saved/layout-2026-10-30`. Test: `node scripts/test-question.mjs`.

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

The same block then says where that bill goes, line by line, in dollars that add up to the estimate. The lines are the town's own published split of a tax bill (`budget.taxDollar`, with its source) where there is one, and otherwise the parts of the tax rate itself (`taxRate.components`, and their `parts` when one agency's rate is divided among funds). Typing a value or moving the slider repaints every line. A rate is read as dollars per $1,000 of assessed value unless `taxRate.per` is 100 (California quotes rates per $100); every bill on the site goes through `taxOn()`, and `check.mjs` fails a rate whose unit looks wrong.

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
- `functions/api/talk.js`, `functions/api/verify.js`, `lib/moderation.js`, `lib/address.js` and `migrations/`: Talk, moderation and the address check.

Run locally: `npx wrangler pages dev .` (runs the functions too).
