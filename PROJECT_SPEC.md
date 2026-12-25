# PROJECT_SPEC.md: Meadows Snow Forecast

Product specification. Tool-agnostic. Describes WHAT the app does and WHY. For HOW, see `ARCHITECTURE.md`. For history and open items, see `CHANGELOG.md`.

Current version: 1.5.0 (see `app/app.js` `APP_VERSION`).

---

## 1. Purpose

Replace a paid Snow-Forecast.com subscription with a fast, glanceable, iPhone-first powder tracker for **Mt. Hood Meadows, Oregon**, built only on free public data.

Success looks like: open the home-screen icon on a chairlift with one bar of signal and know, within a few seconds, how much snow is coming, at which elevation, how wet it will be, whether the upper lifts will be on wind hold, and how much to trust each day's number.

## 2. Hard constraints

- **Free data only.** No paid APIs, no subscriptions, no API keys the user has to set up.
- **iPhone portrait first.** Single column, max content width 448 px (`max-w-md` equivalent), thumb-friendly controls (44 px minimum tap targets), safe-area aware.
- **Installable PWA.** "Add to Home Screen" from Safari, runs full screen (standalone), has its own icon.
- **Works in low signal.** Opens instantly from the last saved forecast and keeps working offline.
- **Static hosting.** No server code. Deploys to GitHub Pages.
- **No build step, minimal dependencies.** Vanilla HTML/CSS/JS.

## 3. Units (always)

| Quantity | Unit |
|---|---|
| Snowfall, snow depth | inches (`"`) |
| Temperature | °F |
| Wind | mph |
| Snow level, freezing level, elevation | feet |

## 4. Resorts

- **Default and only resort today:** Mt. Hood Meadows (lat 45.3350, lon -121.6670, time zone America/Los_Angeles).
- **Multi-resort support is optional and deferred.** The code keeps resort settings in one `RESORT` config object so more resorts (Timberline, Skibowl, Mt. Bachelor, Crystal, Stevens Pass, Mt. Baker) can be added later with a picker. The owner chose "start with Meadows" on 2026-11-29.

## 5. Elevation zones

Every forecast number is shown for the selected zone. Zone tabs sit at the top of the screen and stay visible while scrolling. In the 7-Day Detail view a fourth tab, **All 3 (compare)**, shows the three zones side by side.

The owner chose these three reference points on 2026-11-30 (app-wide since v1.5.0):

| Zone | Elevation used | Where |
|---|---|---|
| Base | 5,366 ft | Main lodge |
| Mid | 6,540 ft | Top of Mt. Hood Express (1,993 m) |
| Summit | 7,300 ft | Top of Cascade Express (7,305 ft) |

Before v1.5.0 the zones were 4,950 / 6,200 / 7,300 ft.

Default zone: Mid (changeable in Settings, remembered on device).

## 6. Forecast horizon and confidence

- Show **every day from today out to 35 days**.
- **Every day gets a confidence score (0-100%)** so the user can see where confidence drops off. The owner asked for this explicitly instead of cutting the forecast at day 16.
- Confidence tiers (used for colors, labels and dividers everywhere):

| Tier | Score |
|---|---|
| High | 70%+ |
| Medium | 45-69% |
| Low | 25-44% |
| Trend | under 25% |

- The app must clearly separate high-confidence short-range numbers from long-range storm guidance (tier badges, faded styling, divider rows, chart markers).

## 7. Screen layout

Three views, switched with pills at the top of the screen:

| Pill | View | Purpose | Default |
|---|---|---|---|
| `Grid` | **Grid** | Dense, scrollable 30-day matrix: when it snows at each elevation, wind, base, confidence, temps | Yes |
| `7-Day` | **7-Day Detail** | On-mountain and weekend prep: what to wear, which zone to ski, when storms hit | |
| `Outlook` | **Extended Outlook** | Multi-week trip planning: storm cycles and snowpack trend to day 35 | |

**Bottom tab bar** (fixed, safe-area aware): `Forecast` (back to the top of the current forecast view; from Outlook it goes to Grid), `Report` (Meadows' morning conditions report, section 20; added v1.9.0), `Parking` (lot status and fill times, section 21; added v1.11.0), `Snowpack` (Outlook view, scrolled to the snowpack chart), `About` (opens the About Meadows Snow card and scrolls to it; replaced `Alerts` in v1.6.3, since NWS alerts already show as banners at the top), `Settings` (opens Settings).

Top of screen (sticky):
1. Header: resort name, "Updated <time>" stamp, refresh button, settings button.
2. **View pills:** `Grid` | `7-Day` | `Outlook`.
3. **Zone tabs:** Base | Mid | Summit, plus **All 3** (compare) in 7-Day Detail only. Grid and Extended Outlook always use one zone.

### 7.0 Grid view (v1.5.0)

Layout follows the Snow-Forecast.com app screen the owner supplied (`docs/reference/forecast-grid-reference.png`), drawn with our own icons and colors and no Snow-Forecast branding.

1. **Elevation precip grid** (below the snow total card): rows 7,300 / 6,540 / 5,366 ft (Summit, Mid, Base; always all three). One small bar per AM / PM / night for days 1-16, one bar per day for days 17-30. Pink = snow, blue = rain, stacked; height = water amount so snow and rain compare fairly. Past periods faded, trend days dimmed. Date labels on Mondays. A white box shows which days are visible in the matrix and follows its scroll; tapping a day scrolls the matrix there.
2. **Snow total slider** (v1.8.0; top card since v1.8.1, above the elevation chart): answers "how much snow between now and the day I ski?" without adding columns by hand.
   - One track with two handles, today (Now) through day 14, one stop per day. Left handle = first day, right handle = last day, both included. Default: now through day 3. Handles can't cross; pushing one past the other moves both.
   - Header shows the span ("Now through Mon 21 · 4 days", "Sun 20 through Tue 22 · 3 days").
   - Three tiles (Summit, Mid, Base) with the total in inches and the model-spread range under it. The selected zone is outlined; tapping a tile switches the Grid zone. The selection is kept while the app stays open.
   - "Now" counts only the hours left today. A note gives the lowest confidence of any day in the span.
3. **Forecast matrix** (selected zone): pinned label column on the left, sideways scroll out to **30 days**.
   - Columns: **AM 6a-12p, PM 12p-6p, night 6p-6a** for days 1-16 (periods already over are skipped). Days 17-30 are one `day` column each (ensemble trend).
   - Day header: date, **Ski Score badge** (tap for breakdown), with a "Ski score" label in the pinned label column, and an expand button that switches that day to **3-hour columns** (6a ... 3a) and back.
   - Rows, top to bottom: weather icon; wind badge (sustained mph in a circle, arrow pointing where the wind blows, colored by gust: white < 15, green 15+, yellow within 5 of the caution threshold, orange caution to hold, red at hold threshold); **New snow (in)** in pink with a gray amount bar; **Base (in)**: cumulative projected depth at the end of the column, one decimal; **Conf**: confidence % colored by tier; Rain (in) in blue; **Max °F** and **Feels °F** as colored bands (pale yellow 40+, pale cyan 33-39, cyan 28-32, sky 20-27, blue 10-19, deep blue under 10); Humid %; Freeze ft in purple.
   - Day columns (17-30): wind shows the ensemble gust ("gust"), Max shows the daily average with "~", Feels and Humid show "-".
   - The card header names the zone and where it is, and the starting base and its source.
4. Units are °F only (owner decision, 2026-11-30); no °C toggle.

Shared below the nav: status banner (errors, stale data, partial sources), one-time iOS bookmark hint ("Bookmark it: tap Share, then Add to Home Screen."), NWS alert banners (tap to expand). Shared at the bottom: **About Meadows Snow** (collapsed pitch on sources and method: four-model median, 82-run ensemble, lead-time blend, elevation snow physics, NWS and SNOTEL ground truth, ridge-top wind, Ski Score; ends with a not-affiliated note), NWS forecaster notes (collapsed), "How this forecast works", data credits. The About copy must stay factually true: public data, no invented accuracy claims.

### 7.1 7-Day Detail view

1. **Summary strip (3x2 cards):**
   - Last 24 hrs observed snow: SNOTEL hourly depth change at 5,380 ft; if SNOTEL is unavailable, the model's past-24-hour snow for the zone, labeled "Model estimate".
   - Next 24 hrs, Next 72 hrs, 7-day total (inches, with confidence badges).
   - Base depth now (same source chain as the Extended view, section 12).
   - Freezing level now (ft), with NWS snow level underneath when available.
   - In compare mode each number shows B / M / S on three lines.
2. **Block size toggle:** 6-hr (default) or 3-hr blocks.
3. **Day cards, days 1-7:**
   - Collapsed: day/date with the day's **Ski Score** badge (section 18), day total with range, a mini bar per time block (snow = blue, mix = purple, rain = rain blue, past blocks faded), confidence badge, chips (**"X" by first chair"** = snow from 6 PM the night before to 9 AM, quality tag of the snowiest upcoming block, Windy / Lift holds, Rain), and a line with high/low, snow level range, max gust and summit gust.
   - Tapping a card animates it open or closed. Today, tomorrow, and any Saturday or Sunday in the 7 days start open.
   - Compare mode: the collapsed card shows B / M / S totals.
4. **Time blocks (expanded card):**
   - 6-hr: Overnight 12a-6a, Morning 6a-12p, Afternoon 12p-6p, Evening 6p-12a.
   - 3-hr: Late night, Pre-dawn, First chair (6-9a), Morning (9a-12p), Midday, Afternoon, Evening, Night.
   - Each block shows: new snow (in), precip type chip (Snow / Mix / Rain / Dry), quality tag, temperature and wind chill ("feels"), sustained wind and peak gust (mph, amber/red at the wind thresholds), summit gust on lower zones, a "Wind risk up top" or "Lift holds likely" chip from the summit gust, and snow level (ft) with its position relative to the zone ("1,900 ft below" in green, "above (rain risk)" in red, "right at this zone" in yellow).
   - Past blocks are faded and labeled "past"; the current block is highlighted "now".
   - Compare mode: one row per block with three zone columns (snow, type, temp/feels, gust), then a line with snow level, summit wind flag and the Mid quality tag.
   - Block snow is scaled so the blocks add up to the day total shown everywhere else.

### 7.2 Extended Outlook view

0. Ski Score appears in the chart callout and as a dot above the bars of the top 5 days scoring 75+ (section 18).
1. **Starting depth card:** "<Zone> snow depth now", the number, its source, and a **Set** button to enter the resort's reported depth.
2. **Snowpack chart card** (section 8), with a sentence naming where confidence drops below High, Medium and to Trend.
3. **Tiles:** Peak depth (with date), Day 35 depth (with change vs now), In 7 days, New snow total over all days. Each with a confidence badge.
4. **How the snowpack projection works:** plain-language notes.
5. **Daily outlook, 35 days:** one row per day with its Ski Score badge, snow and range, quality/rain/wind chips, snow level, temps, gusts and confidence badge, with divider rows where each lower tier starts. Tap a row for detail: four 6-hour blocks, ensemble odds of 1"+/6"+/12"+, each model's number, ensemble ranges, NWS official snowfall, snow and freezing level, snow-to-water ratio, summit gust 8a-4p, confidence and agreement.

The v1.0-1.2 "Daily forecast" view's headline tiles and separate 35-day bar chart were retired in v1.3.0: the tiles moved to the 7-Day summary strip and the bar chart duplicated the snowpack chart.

## 8. Snowpack & outlook chart (the key visual)

### 8.1 Bars

- One stacked bar for **every** forecast day (35), no skipped days.
- Three segments, bottom to top:
  1. **Base snowpack:** the part of today's snow still on the ground (dark slate).
  2. **Added since today:** settled snow added by storms after today (lighter blue).
  3. **Day's new snow:** that day's forecast new snow (bright cyan).
- Base + added = projected on-ground depth for that day. Projected depth + day's new = total skiable depth.
- New-snow opacity fades with the confidence tier. A thin colored strip under each bar also shows the tier.

### 8.2 Truncated, baseline-adjusted Y-axis (required)

The existing base must not dominate the chart. New snow gets most of the height.
- The left axis starts a little below the **lowest base** in the window instead of at 0, so the base slice takes **about 20% (target 15-25%) of plot height** and new/accumulated snow gets **75-85%**.
- There is always at least 12" of headroom above the base so a 1-3" day doesn't look huge.
- If base is small (axis floor would be under 6"), use a normal zero-based axis with no break.
- The truncation must be obvious: a zigzag break across the bottom of the bars, a slash break mark on the left axis with the true floor value, and a note above the chart, e.g. `Base 44" on the ground today. The scale starts at 33" (not 0) so new snow stands out.`
- **All visible numbers are true values:** axis ticks, tooltip, tiles. Never show truncated numbers.

### 8.3 Confidence overlay

- Smooth amber line over the bars on its own right-hand 0-100% axis.
- A dot marks the selected day on the line.

### 8.4 Legend

At the top of the chart: Base snowpack, Added since today, Day's new snow, Confidence.

### 8.5 Touch interaction

- **All mode (default):** all 35 days fit the width. Drag a finger across the chart to scrub; vertical page scrolling still works.
- **Zoom mode:** wide bars (30 px per day), swipe sideways to scroll, tap a day to select.
- A callout above the plot (with a caret pointing at the selected bar) shows: **date, confidence (tier + %), Base, New snow, Total**, with base also showing how much was added since today, e.g. `83" Base (+39") + <1" New snow = 83" Total`.
- Today is selected by default.

## 9. Snow quality labels

One vocabulary across both views.

**When new snow is falling** (day, or a block with 0.5"+ new snow; 0.3"+ for 3-hr blocks), from the snow-to-water ratio:

| Label | Ratio |
|---|---|
| Blower Powder | 14:1+ |
| Powder | 10.5:1+ |
| Dense Powder | 8:1+ |
| Heavy / Cascade Concrete | under 8:1 |

**Precip type overrides** (blocks): Mixed / Wet when 20-80% of the precipitation falls as snow; Rain / Wet when under 20%.

**No meaningful new snow** (blocks only), first match wins:
1. Soft / Slushy: block temp 36°F+.
2. Firm / Icy: 0.1"+ rain in the prior 18 hours and block temp 31°F or colder.
3. Packed Powder: 1"+ new snow in the prior 48 hours.
4. Firm / Groomed: otherwise.

A separate **Rain** chip appears when the zone gets 0.1"+ of rain that day.

## 10. Wind and lift holds

- Show max gust per day for the zone, plus the summit gust during lift hours (8 AM-4 PM) on lower zones.
- 7-Day blocks also show sustained wind and wind chill (NWS formula, using the zone's sustained wind).
- **Windy** (amber) chip when the summit lift-hours gust reaches 35 mph; **Lift holds** (red) at 50 mph. Both thresholds are editable in Settings.
- Red days also note the lifts at risk: Cascade Express, Shooting Star.

## 11. Snow level

Show snow level (ft) per day: NWS official snow level where available (about 7 days), otherwise model freezing level minus 1,000 ft. Show freezing level in day detail.

## 12. Starting snow depth (snowpack view)

Priority order:
1. **User entry** from the resort snow report (with the zone it was measured at). Valid for 3 days.
2. **SNOTEL Mt Hood Test Site** (#651, 5,380 ft, next to the Meadows base area).
3. **Weather model snow depth** (rough; UI prompts the user to tap Set).
4. Zero with a prompt.

Depths are scaled between zones at about 12% per 1,000 ft.

## 13. Settings (stored on device)

Default zone; wind caution threshold (35 mph); lift-hold threshold (50 mph); clear saved forecast. Also remembered on device: current view (`grid`, `near`, `extended`), compare mode, 6-hr/3-hr block size, chart zoom. The app opens on Grid once after updating to v1.5.0, then remembers the last view. Snowpack depth entry lives on the Extended Outlook view.

## 14. Offline and reliability behavior

- On open: render the last saved forecast immediately, then refresh in the background.
- If saved data is over 6 hours old, show a stale warning while updating.
- Auto-refresh when the app comes back to the foreground after 30+ minutes.
- Every data source loads independently. If some fail, show what loaded and name what's missing. If all fail, keep the saved copy and say how old it is.

## 15. Writing style for UI copy and docs

Plain, direct language. No em dashes. Avoid hype words. Numbers over adjectives.

## 19. Forecast accuracy

The app audits its own snow forecasts against measured snow and shows the result.

- **What is graded:** daily new snow (inches) for the Base zone only, 1 to 15 days ahead. Snow only; no wind or temperature.
- **Measured snow:** daily depth gain at USDA SNOTEL 651 (5,380 ft), the closest station to the Base zone.
- **Forecasts graded:** the app's own forecast, saved once a day by a scheduled job. Before saved forecasts exist, archived runs of the same 4 models stand in.
- **Score:** 0-100 per forecast (40% snow vs. no snow at 1", 30% inside range ±1", 30% amount). Ratings shown for days 1-3, 4-7, 8-15, for storm days only, by days ahead, and by confidence tier.
- **UI:** collapsible "Forecast accuracy" card on every view. Collapsed line: "Days 1-3: X/100 · N days scored". Expanded: rating tiles, season totals, by-days-ahead table, confidence check, last 14 days, method and limits. Hidden when no audit data loads.
- **Honesty rule:** the card states the limits (one station, depth gain undercounts snowfall, early history rebuilt from models). No accuracy claims elsewhere in the app.

## 20. Report tab (v1.9.0)

Owner's problem: each morning he reads the Mt. Hood Meadows conditions page and checks the snow stake camera, but the site is bright white, the text is small, and the text can't be zoomed on a phone.

- **Content** (from the resort's own feed, pulled each morning): short "Today's report", live snow stake still, reported snow table (Base and Mid: 12 hr, 24 hr, 48 hr, 7 day, depth, season), the full weather report narrative, terrain gate status (Heather Canyon, Cascade, Vista, Private Reserve), Surface Conditions, Road Conditions, Avalanche Report, and Nordic Center (collapsed).
- **Readability:** app's dark theme. Report text starts at 20 px; A- / A+ buttons step 16 / 18 / 20 / 23 / 26 / 30 px, saved on the device. Pinch-zoom works (the report is in the normal page, not a fixed overlay).
- **Read aloud** (v1.12.0): Listen plays a **recorded** narration of the short report, "Weather report", then the full narrative, made each time the report changes by the free Kokoro voice model (voice af_bella, an energetic US female voice) during the deploy. It plays as normal media through `<audio>`, so it works with the iPhone Silent switch on and shows on the lock screen. Listen / Pause / Resume, Stop (back to 0:00), speed 1x / 1.25x / 1.5x (saved), a progress bar and elapsed / total time. The paragraph being heard is highlighted and kept on screen. The recording keeps playing if you switch tabs. If there's no recording or it fails to play, the button says so and the next tap uses the phone's own voice (prefers Enhanced / Premium US English female voices).
- **Freshness:** header shows "Posted 5:12AM · pulled 6:10 AM today". If the copy is more than 20 hours old or the last pull failed, a note says it isn't this morning's report.
- **Snow stake:** loaded live from the camera each time the tab opens (or after 5 minutes, or on Refresh). Tap for the full-size image. Offline, the last image seen is shown.
- **Pull schedule:** every 15 minutes from 4:00 AM to 3:45 PM Pacific, started by an outside free cron (cron-job.org), with GitHub's scheduler as a backup. Only changed reports are deployed, usually within 2 minutes of the pull.
- **Credit (v1.12.1):** under the short report, "Source: Mt. Hood Meadows — Official Mountain Report" (link to the official report page); under the snow stake, "Image © Mt. Hood Meadows — View live webcam" (link to the official webcam page). Muted `<footer>` lines, links open in a new tab. Only the latest report is served; nothing is archived in the repo.
- **Disclaimer:** About has the full unofficial-use disclaimer with "Visit Official Site"; the app footer (shown on every tab) has a one-line version with "Official site". Copy is the owner's own wording.
- The report's snow numbers are the resort's, shown as reported. They are not mixed into the forecast or the accuracy audit.

## 21. Parking tab (v1.11.0)

Owner's question: when does the main lot fill, and is it trending earlier? Lots: Main, Sunrise, Hood River Meadows (HRM), Twilight (plus Nordic in the current list).

- **Lots right now:** each lot's status (Open, Full, Standby) with the time it changed ("since 9:42 AM"), and any note the resort posts. "Checked" time at top.
- **When lots filled, last 14 days:** dot chart. One column per day (weekends shaded), time of day down the side with earlier at the top, one colored dot per lot that filled. A hollow dot means no lot filled that day; a small dot means the app wasn't logging yet.
- **Trend lines:** per lot, "filled N of M days · avg 9:54 AM · earliest 8:40 AM".
- **Day by day table:** newest first; fill time per lot and when it reopened.
- **History:** the resort only publishes current status, so the app logs every change, starting 2026-12-23. The 14-day view fills in over two weeks.
- **What counts as full:** the resort marks the lot Closed between 5 AM and 7 PM with a note like "At capacity at 8:24AM" (confirmed 12/23). The fill time shown is the one in the note, which can be 20+ minutes earlier than when the status changed. "Reopened" means the lot went back to Open.

## 16. Out of scope (for now)

Accounts, push notifications, paid data, server components, avalanche forecasts, lift status scraping, non-US resorts.

## 17. Acceptance checks

- Loads and renders on iPhone Safari at 390 px width with no horizontal page scroll.
- All units as in section 3.
- Grid shows 30 days: AM/PM/night (or 3-hr) columns for days 1-16 and daily columns for 17-30, with the elevation grid box tracking the matrix scroll.
- 7-Day Detail shows days 1-7 with 6-hr and 3-hr blocks for each zone and for all three side by side.
- Extended Outlook shows 35 days, each with a confidence %.
- Snowpack chart: base slice about 15-25% of height when base is large, break marks visible, tooltip values true.
- Works offline from the saved copy.
- No API keys anywhere in the code.
- Forecast accuracy card shows ratings from `data/audit.json` and hides cleanly when it's missing.

## 18. Ski Score

A 0-100 rating per day and zone (whole numbers; 0-10 before v1.6.0) so the best days to ski stand out without reading every row.

- **Shown:** badge in each Grid day header, next to the date on 7-Day Detail cards and Extended daily rows; inside the snowpack chart callout; a colored dot above the bars of the top 5 days scoring 75+ ("Best ski days" in the legend, score printed above the dot in Zoom). 
- **Tap a badge:** a bottom sheet with a one-line reason ("6" fresh overnight + morning + 24°F daytime (ideal); held back by summit gusts 56 mph (lift holds likely)") and every component's points, plus the forecast confidence.
- **Tiers:**

| Score | Label | Color |
|---|---|---|
| 90+ | Epic Powder | magenta |
| 75-89 | Great | green |
| 50-74 | Fair | slate |
| under 50 | Rough, or **Hold Risk** when summit gusts reach the lift-hold threshold | red |

- **Inputs:** fresh snow from 6 PM the night before to noon (first-chair powder), the prior 3 days of snow (storm cycle), daytime temperature, snow quality of the fresh snow, freezing level vs the zone, rain overnight or during the day, summit gusts during lift hours, daytime cloud cover (bluebird bonus after a 4"+ dump).
- Snow, temperature and freezing level use the selected zone; wind always uses the summit, since that's what closes Cascade Express and the upper lifts. In compare mode the badge uses Mid.
- Days 1-16 use hourly data. Days 17-35 are estimated from daily totals, sky is neutral, and the breakdown says "Estimated".
- Exact formula: `ARCHITECTURE.md` section 9b.
