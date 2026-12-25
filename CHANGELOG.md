# CHANGELOG.md: Meadows Snow Forecast

Newest first. Each entry: what changed, why, and decisions made. Keep the "Next steps" list at the bottom current.

---

## 1.12.1 (2026-12-25): Attribution, official links, unofficial-use disclaimer

- Report tab: under the short report, "Source: Mt. Hood Meadows — Official Mountain Report" linking to skihood.com/mountain-report. The "Posted · pulled" line above it is unchanged.
- Under the snow stake: "Image © Mt. Hood Meadows — View live webcam" linking to the resort's webcam page (skihood.com/mountain-report/mountain-cams, found on their site; the snow stake is on it).
- About: the owner's disclaimer (unofficial, independent reader tool; not affiliated with, endorsed by or sponsored by Mt. Hood Meadows; reports, trademarks and webcam images belong to Mt. Hood Meadows) with a "Visit Official Site" link to skihood.com.
- App footer: a one-line version with an "Official site" link. The footer now shows on the Report and Parking tabs too.
- Official links live in one place, `SRC` in `report/fetch-report.mjs`, and ship in report.json as `links`. `app/report.js` keeps the same three as a fallback; a unit test checks they match and that every external link has `rel="noopener noreferrer"` (all links updated, including links inside the report text).
- Credits use `<footer>` elements and the app's muted text color; no banners.
- Wording note: the owner specified this copy, including its em dashes, an exception to the no-em-dash style rule.

## 1.12.0 (2026-12-24): Recorded narration for the Report tab

- **Listen now plays a recording** of the short report and the full weather narrative, made with Kokoro-82M (free open model, no API, no key) each time the report changes. Voice af_bella. Owner's problems: the phone voice sounded robotic, and on iPhone it went silent with the Silent switch on or stalled while the highlight kept moving.
- Plays through `<audio>` as media (`audioSession.type = 'playback'` on iOS 16.4+), so Silent mode doesn't mute it. Lock screen controls.
- Controls: Listen / Pause / Resume, Stop (back to 0:00), speed 1x / 1.25x / 1.5x (was 0.9x to 1.3x), progress bar, elapsed / total time. Highlighting follows the audio using per-paragraph timings from the build.
- Keeps playing when you switch tabs.
- If the recording is missing or won't play, the UI resets and says so; the next tap uses the phone voice, now preferring Enhanced / Premium US English female voices.
- Caching: keyed by a hash of the narration script and voice settings. Checks every 15 minutes reuse the live MP3; the model is only installed when the text changes. A failed build isn't retried for the same report.
- ElevenLabs free tier checked first and ruled out (credits cover about 4 reports a month; library voices not usable through the API on free; default voices retire 12/31; possible blocking of cloud servers). Decision: Kokoro for everything, which also keeps the "no keys" rule.
- First day: 3 recordings (5:15, 5:33, 6:27), 4 to 6.5 minutes to build, 2.1 to 2.6 MB each.
- Tests: `tests/tts.test.mjs` (7, run before each build), UI mode `audio` with a tone recording.

## 1.11.1 (2026-12-24): Parking fill times from the resort's note; on-time trigger live

- First real fills logged on 12/23: Main "At capacity at 8:24AM", Sunrise "At capacity at 8:54AM", HRM opened 8:54 AM, Main reopened 12:51 PM. Confirms a full lot shows as `CLOSED` (custom_status 3) with an "At capacity at <time>" note.
- The feed's change time was up to 24 minutes after the time in the note (Main: note 8:24, stamp 8:48). Fill time now comes from the note when it has one (within 3 hours before to 5 minutes after the stamp); otherwise the stamp.
- "Reopened" now only counts a return to Open. Going to Standby at the end of the day (4:22 PM on 12/23) no longer shows as a reopen.
- "At capacity" in a note also counts as full.
- On-time trigger is live: the owner set up cron-job.org (every 15 minutes, 4:00 AM to 3:45 PM Pacific) with a fine-grained token limited to this repo (Actions read/write, expires 2027-12-23). Test run returned 204 and started a successful deploy on 2026-12-24 08:35.
- GitHub's reply says API version 2022-11-28 is deprecated and ends 2028-03-10, after the token expires. Update the header when renewing the token.

## 1.11.0 (2026-12-23): Parking tab

- New **Parking** tab (third in the bottom bar, now 6 tabs). Owner's request: see when the main lot fills, day by day, to spot a trend.
  - Lots right now: Main, Sunrise, HRM, Twilight, Nordic with Open / Full / Standby and the time it changed.
  - When lots filled, last 14 days: dot chart (earlier = higher, weekends shaded) for Main, Sunrise, HRM and Twilight, plus "filled N of M days, average, earliest" per lot.
  - Day by day table with fill time and reopen time.
- Source: the parking feed behind skihood.com's "Parking Lots" section. It only has current status and the time of the last change, with no history. So `parking/parking.mjs` logs every change to `parking/data/log.json`, committed by the deploy workflow (`[skip ci]`). History starts today; the 14-day view fills in by Jan 6.
- Because the feed gives the time of each change, a late poll still records the exact fill minute.
- Assumption: a full lot shows as Closed during the day. Not seen yet; to confirm after the first real fill.
- `pages.yml` now has `contents: write` (for the log commit) and deploys when the report or the parking log changed.
- Tests: `tests/parking.test.mjs` (12, run before every deploy), UI mode `parking` with a made-up 10-day log.

## 1.10.0 (2026-12-23): Read the report aloud

- **Listen** button on the Report tab reads the short report and the full weather narrative with the iPhone's built-in voice. Pause / Resume, Stop, and speed (0.9x to 1.3x, saved). The paragraph being read is highlighted and scrolled into view. Owner's request.
- Times are read naturally ("5:12 AM", "9 AM to 4 PM"). Speech stops when you leave the tab.
- Reopening the app no longer redraws the report if it hasn't changed (it used to, which would cut off speech).
- Test mode `speak` (fake speech engine: order, pause, resume, speed, stop on leaving).
- Found: GitHub's scheduler is running the report pulls hours late or not at all (2 of about 17 ran on 12/22, none by 6:26 AM on 12/23). Pulls themselves work.
- Decision (owner): trigger the pull from a free outside cron (cron-job.org, every 15 minutes 4:00 AM to 3:45 PM Pacific) through GitHub's workflow-dispatch API with a token limited to this repo. GitHub's cron stays as a backup. `workflow_dispatch` now has a `force` input; runs without it deploy only when the report changed.
- `deploy-pages` is retried once after 45 s; it failed with "Fetching artifact metadata failed" on 12/22 and 12/23 while GitHub reported no incident.

## 1.9.0 (2026-12-22): Report tab

- New **Report** tab (second in the bottom bar) with Mt. Hood Meadows' morning conditions report in the app's dark theme. Owner's problem: the resort's page is bright white, the text is small, and it can't be zoomed on a phone.
  - Shows the short "Today's report", a live **snow stake** still (Refresh button, tap for full size), the resort's reported snow for Base and Mid, the full weather report, terrain gates, and Surface, Road, Avalanche and Nordic notes.
  - Text starts at 20 px with A- / A+ (16 to 30 px, saved). Pinch-zoom works.
  - Header shows when the resort posted it and when it was pulled; a note appears if the copy isn't from this morning.
- Source: the JSON feed behind skihood.com/mountain-report (no key). The phone can't read it directly (no CORS), so `report/fetch-report.mjs` pulls it in the Pages deploy and writes `data/report.json` into the deployed site only. Nothing is archived in git.
- `pages.yml` now also runs on a schedule: 4:40 to 6:40 AM every 15-30 minutes, then hourly to 3:10 PM (PST). Scheduled runs deploy only when the report changed. First live pull on 2026-12-22: report posted 7:09AM, 5,072 characters.
- Service worker: `/data/` files are network-first (the accuracy card also gets fresh data on first open now); the last snow stake image is kept for offline.
- Tests: `tests/report.test.mjs` (10, run before every deploy), UI mode `report` (sanitizer drops scripts and bad links, size saved, tab switching).

## 1.8.1 (2026-12-18): Snow total card moved up

- The Snow total card is now the first card in the Grid, above the elevation chart. Owner's request.

## 1.8.0 (2026-12-18): Snow total slider in the Grid

- New **Snow total** card between the elevation chart and the matrix. Two handles pick a span from now out to 14 days ahead (both ends included). Tiles show the total for Summit, Mid and Base with the model-spread range; the selected zone is outlined and a tile tap switches zones. Owner's request: "If it's Friday night and I ski Monday, how much falls before then?"
- "Now" counts only the rest of today, so a Friday-night reading doesn't include snow that already fell.
- The card notes the lowest confidence of any day in the span, since a long span mixes high-confidence and trend days.
- Test mode `sum` (drags both handles, crossing, tile tap, totals against the daily numbers).
- Docs: corrected the 1.7.0 note below. Storm days have since been scored (Dec 13: storm days 1-3 rated 61, days 4-7 rated 55).

## 1.7.0 (2026-12-10): Forecast accuracy auditor

- New **audit job** (`audit/audit.mjs`, run daily at 7:17 AM PST by `.github/workflows/audit.yml`). Snow only, Base zone (5,366 ft). Owner's request.
  - Actuals: new snow per day from SNOTEL 651 hourly snow depth (5,380 ft). Gains of 2" or less with under 0.03" of precip are treated as sensor noise.
  - Forecasts: each day the job runs the app's own `buildForecast` and saves days 0-15 to `audit/data/forecasts/<date>.json` (never overwritten). Before those existed, history is rebuilt from Open-Meteo's Previous Runs archive for the same 4 models (no ensembles), 1-7 days ahead.
  - Score per forecast, 0-100: 40% snow vs. no snow right (1" cutoff), 30% measured amount inside the forecast range ±1", 30% amount closeness. Rated by lead time, confidence tier, and storm days only (1"+ forecast or measured).
  - Output: `app/data/audit.json`, deployed with the app. The Pages workflow now also runs after each audit.
- New collapsible **Forecast accuracy** card on every view (`app/accuracy.js`): ratings for days 1-3 / 4-7 / 8-15, storm-day ratings, season totals, table by days ahead, confidence check, last 14 days (measured vs. 1/3/7-day forecasts), method and limits. Hidden if `audit.json` can't load.
- First result (Nov 1 to Dec 9, 39 days, 273 forecasts, mostly rebuilt from models): days 1-3 rated 86, days 4-7 rated 80. Forecasts ran high: 25" forecast the day before vs. 12" of measured depth gain. High-confidence forecasts scored 89, Medium and Low 73. Storm ratings were still collecting at release (see 1.8.0 for the first numbers).
- Decision: SNOTEL depth gain undercounts new snow (settling, warm ground), so a positive bias is partly the yardstick. The card says so.
- `app.js` now exports more helpers for Node (`fetchDeterministic`, `fetchEnsemble`, `omParams`, and others) so the audit reuses the app's math instead of copying it.
- Tests: `tests/audit.test.mjs` (7 tests, run by the audit job before it writes anything) and UI mode `accuracy`.

## 1.6.3 (2026-12-03): About in the bottom bar

- Bottom tab bar: **About** (info icon) replaces Alerts. It opens the About Meadows Snow card and scrolls it into view. NWS alerts still show as banners at the top of every view, and the forecaster notes card is unchanged. Owner's request.

## 1.6.2 (2026-12-03): Bookmark banner closes

- Fix: tapping the X on the "Bookmark it" banner did nothing visible. `.install-hint { display: flex }` overrode the `hidden` attribute, so the banner also showed on every device and after it was dismissed. Added a global `[hidden] { display: none !important; }` rule. Reported by the owner.

## 1.6.1 (2026-12-03): About section

- New collapsible **About Meadows Snow** card on every view (above the forecaster notes): a confident pitch for the sources and method. Every claim matches what the code does; it calls the blend "our blend" and makes no accuracy claims, since the data is public and the repo is public. Owner's request.

## 1.6.0 (2026-12-03): Ski Score out of 100, labeled in the Grid

- Ski Score now shows as a whole number out of 100 (was 0-10 with one decimal) everywhere: Grid headers, 7-Day cards, Outlook list and chart, and the breakdown sheet (each component x 10). Same formula; tiers are now 90+ Epic Powder, 75-89 Great, 50-74 Fair, under 50 Rough / Hold Risk. Owner's request.
- Grid: the pinned label column now says "Ski score" next to the day-header badges.

## 1.5.3 (2026-12-03): Bookmark wording

- The one-time iPhone hint now says "Bookmark it: tap Share, then Add to Home Screen." instead of "Install: ..." (owner's request).

## 1.5.2 (2026-12-03): Updates show up on the next open

- Fix: the service worker filled its new cache through the browser's HTTP cache, and GitHub Pages sends `max-age=600`, so a new version could cache the old `app.js` and keep showing it. Install now fetches the shell with `cache: 'reload'`, background refreshes use `cache: 'no-cache'`, and the worker registers with `updateViaCache: 'none'`. Found during the first live check of 1.5.1.

## 1.5.1 (2026-12-03): Live on GitHub Pages, first live test

- Deployed to GitHub Pages from the public repo `RyanAutomations/Meadows-Snow-Forecast` (`https://ryanautomations.github.io/Meadows-Snow-Forecast/`). Claude now pushes changes directly to `main`; each push redeploys.
- **First run against live data passed:** all sources loaded (ECMWF 9 km, GFS/HRRR, GEM, ICON, ECMWF and GFS ensembles, NWS gridpoint, AFD), including **SNOTEL daily and hourly**, so the USDA API does allow browser (CORS) requests and the hour-and-minute date format works. Early-season SNOTEL depth was 4-5".
- Fix: a Grid day with only one column left (for example just "night" today) had its header text and expand button run into the next day. Narrow headers now stack: short day name, then Ski Score and expand button.
- Owner's name removed from all docs and comments (now "the owner") before publishing.
- Added the hidden files the web upload skipped: `.gitignore`, `.cursorrules`, `app/.nojekyll`.

## 1.5.0 (2026-11-30): Grid view

- **New Grid view, now the default**, modeled on the Snow-Forecast.com screen the owner sent (`docs/reference/forecast-grid-reference.png`) but with our own icons and colors and no Snow-Forecast branding.
- The owner's answers to the plan's 5 questions: (1) new view, (2) scroll out to **30 days**, (3) elevations = **main lodge, top of Mt. Hood Express, top of Cascade Express**, (4) **°F only**, (5) default bottom tab bar.
- **Zones changed app-wide** to 5,366 ft (main lodge), 6,540 ft (top of Mt. Hood Express, 1,993 m), 7,300 ft (top of Cascade Express). Previously 4,950 / 6,200 / 7,300. Sources: Wikipedia (lodge 5,366 ft, Cascade top 7,305 ft) and skiresort.info (Mt. Hood Express top station 1,993 m). `MID_FT` (ensemble elevation) moved to 6,540.
- Elevation precip grid (3 rows x 30 days, pink snow / blue rain bars, white box synced to the matrix).
- Matrix: AM / PM / night columns for days 1-16, daily trend columns 17-30; per-day 3-hr expand; Ski Score in each day header; rows icon, wind badge with direction, New snow, **Cumulative base** (hour-by-hour projection), **Confidence %** (per column lead time), Rain, Max °F, Feels °F, Humid %, Freeze ft.
- Navigation: pills `Grid` | `7-Day` | `Outlook`; fixed bottom tab bar Forecast / Snowpack / Alerts / Settings. App opens on Grid once after the update.
- Data: deterministic call adds `relative_humidity_2m` and `wind_direction_10m`; hourly store extended from 7 to 16 days (`NEAR_STORE_DAYS`); saved forecast ~190 KB.
- Ski Score now uses hourly data for days 1-16 (was 1-7).
- New file `app/grid.js` (added to the service worker shell).
- Tests: new `grid` mode; mocks add humidity and wind direction; all modes pass.

## 1.4.0 (2026-11-29): Ski Score

- New 0-10 **Ski Score** for every day and zone: fresh night + morning snow, 3-day storm cycle, daytime temp, powder quality, freezing level vs zone, rain, summit gusts during lift hours, daytime cloud cover with a bluebird-after-a-dump bonus. Formula and thresholds in `ARCHITECTURE.md` section 9b.
- Tiers: 9.0+ Epic Powder, 7.5-8.9 Great, 5.0-7.4 Fair, under 5 Rough (Hold Risk when summit gusts reach the hold threshold).
- Shown on 7-Day Detail cards, Extended daily rows, the snowpack chart callout, and as "Best ski days" dots on the chart (top 5 days at 7.5+). Tap any badge for a breakdown sheet.
- Decision: wind is always scored at the summit (upper-lift holds); snow and temps use the selected zone. Days 8-35 are estimated from daily totals with neutral sky.
- Decision: the Grid view is still unbuilt (5 questions open), so the Ski Score went into the existing views now; the Grid plan now includes a Ski Score badge in each day header.
- Data: deterministic call adds `cloud_cover`; `fc.near.zones[z].cloud`.
- Tests: new `ski` mode; mock adds cloud cover. All modes pass.

## 1.3.0 (2026-11-29): 7-Day Detail view, two-view layout

- **New default view, 7-Day Detail**, for on-mountain and weekend prep. View switcher is now `7-Day Detail` | `Extended Outlook`.
- Summary strip: Last 24 hrs observed (SNOTEL hourly depth change, model fallback), Next 24 / 72 hrs, 7-day total, base depth now, freezing level now (plus NWS snow level).
- Day cards for days 1-7 with mini bars per time block, "by first chair" snow chip (6 PM to 9 AM), quality, wind and rain chips. Tap to expand with an animated open; today, tomorrow and weekend days start open.
- Time blocks: 6-hr (Overnight, Morning, Afternoon, Evening) or 3-hr, each with snow, precip type (Snow/Mix/Rain), quality tag, temperature and wind chill, sustained wind and gusts, summit lift-hold warning, and snow level relative to the zone.
- **All 3 compare** tab (7-Day Detail only) shows Base/Mid/Summit side by side in the summary, cards and blocks.
- **Extended Outlook** = the snowpack chart (unchanged) + confidence drop-off sentence + the 35-day daily list. Retired: the old headline tiles (moved to the 7-day strip) and the separate 35-day bar chart (duplicated the snowpack chart).
- Data: deterministic call now adds `wind_speed_10m` and `past_days=1`; new `fc.near` hourly store (48 h back through day 7, per-model snow/swe/precip plus median temp, freezing level, sustained wind, gust); new SNOTEL hourly call.
- Sustained wind model: max(10 m wind, free-air wind x 0.9 summit / 0.75 mid).
- Snow quality names unified across both views: Blower Powder (14:1+), Powder (10.5+), Dense Powder (8+), Heavy / Cascade Concrete; plus block tags Mixed / Wet, Rain / Wet, Soft / Slushy, Firm / Icy, Packed Powder, Firm / Groomed. (Day-level thresholds changed from 14/11.5/9/7.5.)
- Settings gain `compare` and `blockHrs`; saved `daily`/`snowpack` view names migrate to `near`/`extended`.
- Tests: new `near` mode; mocks add `wind_speed_10m`, `past_days` and SNOTEL hourly. All 8 modes pass. Saved forecast is now ~130 KB.

## 1.2.1 (2026-11-29): Moved to local project folder

- Project moved out of chat into this folder, which is now the single source of truth.
- New layout: deployable files in `app/`, offline test harness in `tests/`, reference screenshots in `docs/screenshots/`.
- Added `PROJECT_SPEC.md`, `ARCHITECTURE.md`, `CHANGELOG.md`, `CLAUDE.md` (plus `AGENTS.md` and `.cursorrules` mirrors), `README.md`.
- Added `deploy/github-pages-workflow.yml` so GitHub Pages deploys `app/`. It must be copied to `.github/workflows/pages.yml` (remote tools can't write `.github/` on this PC) and Pages source set to "GitHub Actions".
- `tests/run.js` made portable (relative paths, `require('playwright')`).
- No app code changes; `APP_VERSION` stays 1.2.0.
- Workflow decision (owner): disk first, chat second. Docs must be updated after every meaningful change.

## 1.2.0 (2026-11-29): Truncated snowpack chart axis

- Snowpack chart Y-axis now starts just below the lowest base so the existing pack takes about 20% of plot height and new snow about 80%.
- Minimum 12" headroom above base; zero-based axis when base is small.
- Truncation cues: zigzag across bars, slash break on the left axis with the true floor value, note above the chart.
- Bars split into three segments: base (today's pack), added since today (settled new snow), day's new snow. Decision: needed so earlier storms don't grow back into a tall base block. The owner confirmed on 2026-11-30: keep three segments.
- Callout shows base with "(+X")" added since today; all values true depths.

## 1.1.0 (2026-11-29): Snowpack & outlook view

- View switcher (Daily forecast / Snowpack & outlook) in the sticky nav.
- Starting depth: manual entry (3 days) > SNOTEL Mt Hood Test Site #651 via USDA AWDB REST > Open-Meteo `snow_depth` > 0. Zone scaling 12% per 1,000 ft.
- Daily projection with settling (new snow 80%, pack 0.5%/day), degree-day melt (0.05"/°F-day, density 0.35), rain loss (1.5" per inch).
- Stacked bar chart for all 35 days, smooth confidence line on right axis, tier strip, legend, All (scrub) and Zoom (scroll + tap) modes, callout with date/base/new/total/confidence.
- Tiles: peak depth, day 35, in 7 days, total new snow.
- Ensemble days now carry zone mean temp and rain so the projection reaches day 35.
- Fixed: dialog `returnValue` reuse bug that re-saved settings after "clear".

## 1.0.0 (2026-11-29): First build

- Plan approved by the owner with these decisions: host on GitHub Pages; forecast to 35 days with a confidence score on every day; Mt. Hood Meadows only for now.
- Data: Open-Meteo deterministic (ECMWF 9 km, GFS+HRRR, GEM, ICON) at 3 elevations; ECMWF 51-member and GFS 31-member ensembles; GFS pressure-level wind; NWS gridpoint, alerts, AFD.
- Zone snow math from temperature-based phase and snow-to-water ratio; quality labels.
- Confidence = lead-time prior x model/ensemble agreement; tiers High/Medium/Low/Trend.
- Daily view: headline tiles, 35-day snow + confidence chart with drop-off markers, day list with tier dividers, day detail with 6-hour blocks, per-model numbers, ensemble odds, NWS comparison.
- Wind: summit gust from 10 m gust and free-air wind x 1.3; lift-hold flag from 8 AM-4 PM summit gust (35/50 mph defaults).
- PWA: manifest, icons, service worker, localStorage cache, install hint, offline banner.
- Dropped sources: NWAC (API restricted), Synoptic/MesoWest (token required).

---

## Next steps / open items

- [ ] **Narration:** owner to listen and choose between af_bella (current) and af_heart; maybe a mini player that stays visible while scrolling the report.
- [ ] **Token renewal:** the cron-job.org token expires 2027-12-23; renew before then and update `X-GitHub-Api-Version` (2022-11-28 ends 2028-03-10).
- [ ] Check a few mornings that the Report tab says "pulled" before 5:30 AM.
- [ ] Check after a few mornings that the first scheduled pull lands before the owner opens the app (about 6:30 AM); move the cron earlier if not.
- [ ] If the resort changes its feed, the Report tab shows a "not available" card; update `buildReport` and the fixture.
- [ ] Watch the storm-day ratings once real storms arrive; they matter more than the dry-day-heavy headline.
- [ ] If the forecast keeps running high against SNOTEL, consider a second yardstick (Meadows' own snow report) before tuning the snow-to-water ratios.
- [ ] Days 8-15 ratings start about Dec 18, once app snapshots are 8+ days old.
- [ ] Check the Grid's period numbers against Snow-Forecast.com for a week or two, then decide whether to cancel that subscription.
- [ ] Tune Ski Score weights after a few real ski days (compare scores with how the days actually skied).
- [ ] Install on iPhone (Safari > Share > Add to Home Screen) and use it on the mountain.
- [ ] Check the 7-day sustained wind and wind chill against the Meadows lift-status history on a windy day; tune `SUST_FACTOR` if needed.
- [ ] Compare a few storms against Meadows' reported totals; add an orographic multiplier if forecasts run low.
- [ ] Optional: more resorts via the `RESORT` config plus a picker.
- [ ] Optional: show the last 7 days of observed SNOTEL depth left of "Now" on the snowpack chart.
