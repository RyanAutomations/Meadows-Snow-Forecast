# ARCHITECTURE.md: Meadows Snow Forecast

How the app works. Read `PROJECT_SPEC.md` first for what it must do.

---

## 1. Repository layout

```
Meadows Snow Forecast/
├── CLAUDE.md               Standing rules for any AI assistant (read first)
├── AGENTS.md               Same rules, for tools that read AGENTS.md
├── .cursorrules            Same rules, for Cursor
├── PROJECT_SPEC.md         Product spec (what and why)
├── ARCHITECTURE.md         This file (how)
├── CHANGELOG.md            History, decisions, next steps
├── README.md               Human quick start: deploy, install, test
├── app/                    The deployable PWA (everything served lives here)
│   ├── index.html          Markup for both views (7-Day Detail, Extended Outlook), dialogs, footer
│   ├── styles.css          All styling (dark theme, mobile-first)
│   ├── app.js              Fetching, snow math, confidence, 7-day blocks, Ski Score, snowpack projection, rendering
│   ├── grid.js             Grid view (loaded after app.js, uses its globals)
│   ├── accuracy.js         Forecast accuracy card (reads data/audit.json)
│   ├── report.js           Report tab (reads data/report.json, live snow stake)
│   ├── parking.js          Parking tab (reads data/parking.json)
│   ├── data/audit.json     Audit report, written daily by the audit job
│   ├── data/report.json    Mountain report, written at deploy time (not in git)
│   ├── data/report-audio.mp3  Report narration, built at deploy time (not in git)
│   ├── data/parking.json   Parking summary, written at deploy time (not in git)
│   ├── sw.js               Service worker (offline cache)
│   ├── manifest.webmanifest
│   ├── .nojekyll           Tells GitHub Pages not to run Jekyll
│   └── icons/              icon-180 (apple-touch), 192, 512, maskable-512
├── audit/
│   ├── audit.mjs           Forecast auditor (Node 22, no dependencies)
│   └── data/               actuals.json, reconstructed.json, forecasts/<date>.json snapshots
├── tests/
│   ├── run.js              Playwright harness: serves app/, mocks all APIs, iPhone viewport
│   ├── mock.js             Mock API responses shaped like the real ones
│   ├── audit.test.mjs      Unit tests for the auditor
│   ├── report.test.mjs     Unit tests for the report fetcher
│   └── fixtures/report-api.json   Made-up feed sample (same shape as the real one)
├── docs/screenshots/       Reference screenshots (from mock data)
├── .github/workflows/      pages.yml (deploy), audit.yml (daily audit)
├── report/fetch-report.mjs  Mountain report fetcher (runs in pages.yml)
├── report/tts/             Narration build: tts.mjs, package.json + lock (kokoro-js 1.2.1); node_modules and .model-cache ignored
├── parking/parking.mjs     Parking poller (runs in pages.yml)
│   └── data/log.json       Every lot status change seen (committed by the workflow)
├── deploy/                 Copies of both workflows (github-pages-workflow.yml, audit-workflow.yml)
└── .gitignore
```

No build step. `app/` is served as-is.

## 2. Runtime flow

```
init()
 ├─ render saved forecast from localStorage (instant paint)
 ├─ refresh()  (in background)
 │   ├─ Promise.allSettled([
 │   │    fetchDeterministic()   Open-Meteo forecast, 4 models x 3 elevations, past 1 day + 16 days
 │   │    fetchJSON(upperURL())  Open-Meteo GFS pressure-level wind
 │   │    fetchEnsemble(ecmwf_ifs025, 15)
 │   │    fetchEnsemble(gfs05, 35)
 │   │    fetchNWS()             points -> gridpoint + alerts + AFD
 │   │    fetchSnotel()          USDA AWDB SNOTEL depth
 │   │    fetchModelDepth()      Open-Meteo snow_depth fallback
 │   │    fetchSnotelHourly()    USDA AWDB SNOTEL hourly depth, last ~30 h
 │   │  ])
 │   ├─ buildForecast(raw) -> fc       (pure function, all math)
 │   ├─ fc.snowpackObs = { snotel, model, snotel24 }
 │   ├─ save fc to localStorage
 │   └─ render()  -> renderNear() (7-Day Detail) or renderSnowpack() + renderConfNote() + renderDays() (Extended Outlook)
 └─ register sw.js
```

`render()` reads `state.fc` and `state.settings`. Switching zone, view, compare mode or block size only re-renders; it never refetches. The 7-day time blocks and the snowpack projection are computed at render time from data saved in `fc`, so a manual depth entry or a 3-hr/6-hr switch takes effect instantly.

## 3. Data sources and endpoints

All are free, keyless, and called directly from the browser.

### 3.1 Open-Meteo forecast API (deterministic models)

`GET https://api.open-meteo.com/v1/forecast`

| Param | Value |
|---|---|
| latitude, longitude | resort lat/lon repeated 3 times, comma-separated (one per zone) |
| elevation | zone elevations in meters, comma-separated (1636, 1993, 2225). Open-Meteo downscales temperature to this height |
| hourly | `temperature_2m,precipitation,freezing_level_height,wind_speed_10m,wind_gusts_10m,cloud_cover,relative_humidity_2m,wind_direction_10m` |
| models | `ecmwf_ifs,gfs_seamless,gem_seamless,icon_seamless` |
| forecast_days | 16 |
| past_days | 1 (so the hourly series starts at 00:00 yesterday; used for the last-24h model estimate and the prior-snow/rain checks behind quality tags) |
| temperature_unit / wind_speed_unit / precipitation_unit | fahrenheit / mph / inch |
| timezone | America/Los_Angeles |

- Response is an **array of 3 objects** (one per location/zone).
- With multiple models, keys are suffixed: `temperature_2m_ecmwf_ifs`. With one model, keys are bare. `seriesOf()` handles both.
- **Fallback chain** if the request returns a 4xx (unknown model id): `ecmwf_ifs025,gfs_seamless,gem_seamless,icon_seamless` → `gfs_seamless,gem_seamless` → `best_match`. Network errors and 5xx skip the chain.
- `gfs_seamless` blends HRRR (3 km) into the first ~48 hours.
- ICON ends around day 7.5; ECMWF around day 15; GFS/GEM day 16. Missing hours are null and handled.

### 3.2 Open-Meteo upper-air (summit wind)

Same endpoint, single location, `models=gfs_seamless`, `forecast_days=16`,
`hourly=wind_speed_850hPa,wind_speed_700hPa,geopotential_height_850hPa,geopotential_height_700hPa`.
Used to interpolate free-air wind to each zone's height. (ECMWF 9 km has no pressure levels, so GFS is used.)

### 3.3 Open-Meteo ensemble API

`GET https://ensemble-api.open-meteo.com/v1/ensemble`

| Call | models | forecast_days | members |
|---|---|---|---|
| ECMWF | `ecmwf_ifs025` | 15 | 51 |
| GFS | `gfs05` | 35 | 31 |

Single location at mid elevation (1993 m, `MID_FT` = 6,540 ft). `hourly=temperature_2m,precipitation,freezing_level_height,wind_gusts_10m`. If a 400 comes back (variable not offered for that model), retry with `temperature_2m,precipitation` only.
Member keys: `precipitation` (control) and `precipitation_member01..NN`; `membersOf()` collects them by suffix.

### 3.4 NWS (api.weather.gov)

| Step | Endpoint | Use |
|---|---|---|
| 1 | `/points/45.3350,-121.6670` | gridId, gridX, gridY, forecastGridData URL (cached forever in localStorage `sf.nwspoint.v1`) |
| 2 | `forecastGridData` (`/gridpoints/{office}/{x},{y}`) | `snowfallAmount` (mm), `snowLevel` (m), `elevation` |
| 3 | `/alerts/active?point=lat,lon` | Alert banners |
| 4 | `/products/types/AFD/locations/{office}` then the first product's `@id` | Forecaster discussion text |

Gridpoint values use ISO 8601 intervals (`2026-11-29T18:00:00+00:00/PT6H`). `nwsHourly()` spreads amounts evenly across the hours and repeats states (snow level) per hour, keyed by resort-local hour.
No custom headers are sent (browsers can't set User-Agent and extra headers trigger CORS preflights).

### 3.5 USDA NRCS AWDB (SNOTEL)

`GET https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=651:OR:SNTL&elements=SNWD,WTEQ&duration=DAILY&beginDate=<today-10>&endDate=<today>`

- Station: Mt Hood Test Site, #651, 5,380 ft. Values are start-of-day, inches.
- Parsed defensively: `walk()` finds any object with `stationElement.elementCode` and a `values` array.
- Second call for the 7-Day summary: same endpoint with `elements=SNWD&duration=HOURLY&beginDate=<now-30h as 'YYYY-MM-DD HH:mm'>&endDate=<now>`. `fetchSnotelHourly()` takes the latest reading and the reading closest to 24 h earlier (must be within 4 h) and returns `{ change, depthNow, hours, at }`. Shown as "Last 24 hrs" (a negative change shows 0 with "Depth down X" (settling/melt)").
- Verified live on 2026-12-03: the API allows browser (CORS) requests and accepts the hour-and-minute format for hourly requests. If the browser blocks it, the app falls back (section 3.6) and the UI asks the user to enter the depth.

### 3.6 Open-Meteo model snow depth (fallback)

Forecast endpoint, 3 zone elevations, `hourly=snow_depth`, `forecast_days=1`, best-match model. Value at the current hour, converted to inches.

### 3.7 Call budget

About 11 HTTP calls per refresh: 5 Open-Meteo, 4 NWS (the points lookup is cached after the first run), 2 USDA. Open-Meteo's free tier allows up to 10,000 calls per day for non-commercial use, with CC BY 4.0 attribution (in the footer).

## 4. Unit handling

All conversions read the API's own unit strings, so an upstream unit change won't silently break math.

| Function | Input units handled | Output |
|---|---|---|
| `toF(v, u)` | `°F`, otherwise treated as °C | °F |
| `toIn(v, u)` | `inch`, `cm`, otherwise mm | inches (precip) |
| `toDepthIn(v, u)` | `inch`, `ft`, `cm`, `mm`, otherwise m | inches (snow depth) |
| `toFt(v, u)` | `ft`, otherwise m | feet |
| `toMph(v, u)` | `mph`/`mp/h`, `km/h`, `kn`, `m/s` | mph |

Times: Open-Meteo returns local times when `timezone` is set; NWS returns UTC and is converted with `localKey()` (Intl, America/Los_Angeles) to `YYYY-MM-DDTHH:MM`. Day grouping uses the first 10 characters.

## 5. Snow math (per hour, per zone)

```
frac = clamp((36 - tempF) / 5, 0, 1)      // 31°F or colder = all snow, 36°F+ = all rain
slr  = interp(SLR_PTS, tempF)              // [[5,18],[12,16],[18,14],[23,12],[27,10],[30,8.5],[33,7],[36,6]]
snow_in = precip_in * frac * slr
swe_in  = precip_in * frac
rain_in = precip_in * (1 - frac)
```

- Deterministic zones: temperature comes from Open-Meteo's elevation downscaling.
- Ensemble zones: mid-elevation temp adjusted by `LAPSE_F_PER_KFT = 3.5` °F per 1,000 ft.
- Quality label from daily `snow / swe` ratio via `qualityFor()`: 14+ Blower Powder, 10.5+ Powder, 8+ Dense Powder, else Heavy / Cascade Concrete (same thresholds as the 7-day block tags).

## 6. Daily blend

Per day, per zone:
- `detTotals`: each model's daily snow sum (needs 18+ valid hours).
- `ens`: all ensemble members covering that day (ECMWF + GFS combined up to day 15, GFS only after), with p10/p25/p50/p75/p90 and odds of 1"/6"/12"+.
- Blend: `snow = w * median(detTotals) + (1 - w) * ens.p50`, with `w = 0.75` (days 0-2), `0.55` (days 3-6), `0.35` (days 7+). If only one source exists, use it.
- Range: `[min(detMin, p25), max(detMax, p75)]`.
- 6-hour blocks: hourly cross-model medians, rescaled so blocks sum to the blended daily total.

Headline tiles: Next 24/72 hrs = median across models of hourly sums from the current hour. 7-day and 35-day = sum of daily blends (range = sum of daily ranges).

## 7. Confidence

```
prior(lead)  = interp(PRIOR_PTS, leadDays)   // [[0,97],[1,94],[2,90],[3,85],[5,75],[7,62],[10,45],[14,28],[21,15],[28,10],[35,7]]
spreads      = (p75 - p25) / (p50 + 3)  for ensembles
               (max - min) / (median + 3) for models (2+ models)
agreement    = 1 - clamp(mean(spreads), 0, 1)     // 0.5 if nothing to compare
confidence   = round(100 * (prior/100)^0.7 * agreement^0.3)
```
Tier cutoffs: 70 / 45 / 25. Tile confidence = mean of the days it covers.

## 8. Wind

```
freeAir(zone) = linear interp of wind_speed between 850 and 700 hPa geopotential heights
gust(zone)    = max(model 10 m gust, freeAir * factor)   factor: summit 1.3, mid 1.15, base 0 (10 m gust only)
summitOpsGust = max summit gust in hours 8-16 (local)
```
Flags compare `summitOpsGust` to the Settings thresholds. Beyond day 16, gust is the ensemble median daily max (marked with `~`).

## 9. Snow level

NWS `snowLevel` median for the day when 12+ hours exist; otherwise model freezing level (during precip hours when possible) minus 1,000 ft; beyond day 16, ensemble freezing level minus 1,000 ft (falls back to a lapse-rate estimate).

## 9a. 7-Day Detail data (build time + render time)

**Build time** (`buildForecast`, stored as `fc.near`): hourly series from 48 h before now through the end of day 16 (`NEAR_STORE_DAYS`, was day 7 before v1.5.0).
```
fc.near = {
  time: ['YYYY-MM-DDTHH:MM', ...],   // resort-local hours
  nowIdx,                            // index of the current hour
  nwsSL: [ft | null],                // NWS snow level per hour
  zones: { base|mid|summit: {
    models: { modelId: { snow: [in], swe: [in], p: [in] } },   // per model, for median-of-sums
    T: [°F], fzl: [ft], sust: [mph], gust: [mph], cloud: [%], rh: [%]   // cross-model hourly medians
    wdir: [deg]                    // wind FROM direction, vector mean across models weighted by 10 m speed
  } }
}
sust(zone) = max(model 10 m wind, freeAir * SUST_FACTOR)   SUST_FACTOR: summit 0.9, mid 0.75, base 0
gust(zone) = max(model 10 m gust, freeAir * gust factor)    (section 8)
```
Values are rounded (0.01" for snow/precip, whole numbers otherwise); the saved forecast is about 190 KB.

**Render time** (`renderNear`, `dayBlocks`, `blockStats`):
- Hours are looked up by `'YYYY-MM-DDTHH'` key; a block is hours `[k*hrs, (k+1)*hrs)` of the day (hrs = 6 or 3).
- `modelSum(zone, hours, key)`: each model's sum over the block (needs half the hours non-null, scaled up for gaps), then the median across models, plus min/max as the range.
- Precip type: `swe / precip` at the zone: 0.8+ Snow, 0.2-0.8 Mix, under 0.2 Rain; none if precip < 0.01".
- Temperature = mean of hourly medians; wind chill = NWS formula `35.74 + 0.6215T - 35.75V^0.16 + 0.4275T V^0.16` (only when T <= 50°F and V >= 3 mph) with V = mean sustained wind; gust = max hourly gust; the summit gust drives the lift-hold chips in every zone.
- Snow level: mean NWS snow level for the block, else mean freezing level minus 1,000 ft. Relative position = zone elevation minus snow level (within 200 ft = "right at this zone").
- Quality tag (`qualityTag`): rules in `PROJECT_SPEC.md` section 9, using the block plus prior-48 h snow and prior-18 h rain sums (`priorTotals`).
- Block snow is scaled by `day total / sum of block medians` so blocks add up to the blended day total from section 6.
- "By first chair" = model-median snow from 18:00 the day before to `FIRST_CHAIR_HOUR` (09:00).
- Last 24 hrs fallback (no SNOTEL): model-median snow over the 24 hours before `nowIdx`.
- Default open cards: day 0, day 1, and any Saturday/Sunday in days 0-6. Open state is kept in memory only.

## 9b. Ski Score (`skiScore(fc, day, zone)`, render time)

Components are worked in 0-10 points; the shown score is `round(clamp(total, 0, 10) x 10)`, a whole number 0-100 (v1.6.0; before that the 0-10 total was shown with one decimal). The breakdown sheet also shows each component x 10. Constants in the `SKI` object at the top of the Ski Score section of `app/app.js`.

**Windows** (days 0-15 when the day has 5+ hourly values between 9 AM and 4 PM, from `fc.near`, model-median sums via `modelSum`):
- `fresh` = snow from 18:00 the previous day to 12:00 (night + AM).
- `daySnow` = snow 09:00-16:00; `dayT` = mean temp 09:00-16:00; `cloud` = mean cloud cover 09:00-16:00.
- `rain` = precip minus snow-water over the fresh + day windows. `slr` = fresh snow / fresh snow-water.

**Days 16-34 (estimated, no hourly data):** `fresh = 0.5 x previous day's snow + 0.5 x this day's snow`; `daySnow = 0.3 x day snow`; `rain = 0.6 x day rain`; `dayT = tLo + 0.65 x (tHi - tLo)`; cloud unknown.

**Score = 3.5 (BASE) + components, clamped to 0-10:**

| Component | Points |
|---|---|
| Fresh snow | `4.5 x (1 - e^(-fresh/5))` (2" = 1.5, 6" = 3.2, 12" = 4.1) |
| Storm cycle | `1.0 x (1 - e^(-S/15))`, S = sum of the 3 previous days' snow |
| Daytime temp | < 5°F: 0 · 5-14: +0.5 · 15-28: +1.0 · 29-32: +0.5 · 33-36: -0.5 · > 36: -1.5 |
| Fresh snow quality (fresh >= 1") | ratio >= 14:1: +0.5 · < 8:1: -0.5 |
| Freezing level vs zone | 1,000+ ft below: +0.5 · more than 500 ft above: -0.5 |
| Rain | `-2.0 x min(1, rain / 0.3")` |
| Summit gust 8 AM-4 PM (G), with A = caution and R = hold thresholds from Settings (35/50) | G >= R + 15: -4.0 · G >= R: -3.0 · A <= G < R: `-0.3 - 1.5 x (G - A)/(R - A)` · A-10 <= G < A: up to -0.3 |
| Sky (hourly days) | `1.0 x (1 - cloud/100)`, minus 0.5 if 3"+ falls during ski hours (visibility) |
| Sky (estimated days) | +0.5 neutral, minus 0.5 if heavy day snow |
| Bluebird bonus | +1.0 when fresh >= 4" and cloud < 40% |

Examples: calm, dry, 23°F, unknown sky = 5.0 (Fair). 6" overnight, 24°F, partly cloudy, calm = about 8.1 (Great). 12" overnight then bluebird at 20°F = 10. Rain at 37°F with 55 mph summit gusts = 0.

**Tier (0-100 score):** 90+ Epic Powder, 75+ Great, 50+ Fair, else Rough; "Hold Risk" replaces "Rough" when G >= R.
**Summary line:** the two largest positive components (sky only if > 0.6) and the two largest negatives ("held back by ...").
**Extended chart:** `r.top` marks the 5 highest-scoring days with score >= 75.

## 9c. Grid view (`app/grid.js`, render time)

- **Columns** (`gridColumns`): for each of the first `GRID_DAYS` (30) days, if `fc.near` has 12+ hours for it, periods AM [6,12), PM [12,18), night [18,30) (hours past 24 are the next day). Expanded days use 3-hr periods from 6 to 30. Day 0 also gets [0,6) labeled "night" (yesterday's night) if it isn't over. Periods entirely before `nowIdx` are skipped. Other days get one `day` column.
- **Snow per column** (`scaledSum`): model-median sum per calendar date inside the column, times that date's scale factor `day total / model-median day sum` (clamped 0.25-4), so columns agree with the blended day totals everywhere else. swe and precip use the same per-date sums unscaled.
- **Precip type, wind chill, gust, freezing level**: as in section 9a, over the column's hours. Max °F = max hourly temp. Feels °F = wind chill of the column's lowest temp at its mean sustained wind. Humid = mean `rh`. Direction = vector mean of hourly `wdir`.
- **Confidence per column**: `confidenceScore(lead, day agreement)` with lead = hours from now to the column's middle hour / 24.
- **Cumulative base** (`gridBase`), hour by hour from `nowIdx` (hours before now hold the start depth):
  ```
  start = startDepth(fc, zone)                      // same chain as the snowpack chart
  each hour: snow = model-median snow x date scale; rain = precip - swe
             settle = (1 - 0.8) / 24 x (snow in the last 24 h)     // new snow loses 20% over its first day
             melt = T > 32 ? 0.05 x (T - 32) / 24 / 0.35 : 0
             base = max(0, base x (1 - 0.005/24) + snow - settle - melt - rain x 1.5)
  column value = base at the column's last hour
  ```
  After the hourly data ends, the daily rule from section 10 continues, and each day column shows base + that day's new snow.
- **Snow total slider** (`sumDays`, `bindSumCard`): per zone, for days 0-14 (`SUM_DAYS` = 15), `{snow, lo, hi, conf, tier}` from `fc.days[i].zones[z]`. Day 0 is scaled by the share still ahead: `scaledSum(hours from nowIdx to midnight) / day snow`, clamped 0-1. Span total = sum of `snow`; range = sum of `lo` and sum of `hi` (shown only when 1"+ apart). Two stacked `<input type=range>` (pointer events only on the thumbs, 28 px thumbs in a 44 px row); handles are kept in order on input. Selection lives in `gridState.sumFrom/sumTo` (memory only, since day indexes shift each day). Values update in place; no grid re-render.
- **Weather icon** (our SVGs): snow 2"+ heavy snow; snow; mix; rain; else cloud cover < 25% sun or moon (night columns), < 70% partly cloudy, else cloudy; unknown cloud = gray cloud.
- **Elevation grid**: per zone, per period (or day), liquid amounts: snow-water and rain stacked, scaled to the largest value on screen. Day 17-30 bars use day snow / snow-to-water ratio (or /10) and day rain.
- **Scroll sync**: on matrix scroll, the first and last day groups in view set the elevation grid's white box (`#egBox`); the elevation grid scrolls to keep it visible. Tapping an elevation day (`.eg-hit`) smooth-scrolls the matrix to that day's first column. Expanding a day re-renders and restores the matrix scroll position.

## 10. Snowpack projection (render time)

```
start = startDepth(fc, zone)       // override (<= 3 days old) > SNOTEL > model > 0
                                   // scaled by depthScale(fromFt, toFt) = clamp(1 + 0.12*(to-from)/1000, 0.5, 1.6)
base = start
for each day:
  new   = day.zones[zone].snow
  total = base + new
  melt  = tMean > 32 ? 0.05 * (tMean - 32) / 0.35 : 0      // MELT_DDF / PACK_DENSITY
  rainLoss = rain * 1.5                                   // RAIN_DEPTH_LOSS
  next base = max(0, base * (1 - 0.005) + new * 0.8 - melt - rainLoss)
  floor = min(start, base)   // today's pack still on ground  -> dark segment
  accum = base - floor       // added since today              -> light segment
```
Constants are at the top of `app/app.js`.

## 11. Snowpack chart scaling (`spScale`)

```
floorMin = min(start, every day's base)
newSpan  = max(12, maxTotal - floorMin) * 1.06
yMin     = floorMin - max(4, newSpan / 4)        // base slice ~20% of plot height
if yMin < 6: yMin = 0                            // plain zero-based axis, no break
yTop     = floorMin + newSpan, rounded up to a nice step
step     = first of [1,2,3,4,6,8,12,18,24,36,48,72] >= (yTop - yMin) / 4
ticks    = multiples of step in range, dropping any closer than 9% of the range to yMin
```
Rendering: a fixed left axis SVG (true inch values, bottom label = yMin with slash break), a scrollable plot SVG (bars, zigzag break when yMin > 0, confidence path via Catmull-Rom to Bezier `smoothPath()`), and a fixed right axis SVG (0-100%). Plot y-mapping: `y(v) = top + plotH * (1 - (v - yMin) / (yTop - yMin))`.

Interaction: pointer events on the plot SVG. All mode: `touch-action: pan-y` on the scroller, pointer capture for scrubbing. Zoom mode: native horizontal scroll, select on pointerup if movement < 10 px. `spSelect()` updates only the selection band, dot and callout (no full redraw). `positionCallout()` clamps the callout and caret to the visible area and re-runs on scroll.

## 12. Main data structure (`fc`, saved to localStorage)

```
fc = {
  builtAt: epoch ms,
  nowKey: 'YYYY-MM-DDTHH:MM' (resort local),
  sources: [string],                    // what actually loaded
  alerts: [{ event, headline, severity, ends, desc, instr }],
  afd: { time, text, office } | null,
  zones: { base|mid|summit: { h24, h72, d7, d35: { v, lo, hi, conf, days? } } },
  days: [ {                             // 35 entries
    date: 'YYYY-MM-DD', i: 0..34,
    snowLevelFt, snowLevelSrc: 'NWS'|'model', freezingFt,
    summitOpsGust,
    nws: { snow, elevFt } | undefined,
    zones: { base|mid|summit: {
      snow, lo, hi, detMed, detMin, detMax, nModels, perModel: { modelId: inches },
      ens: { n, p10, p25, p50, p75, p90, pr1, pr6, pr12, systems } | null,
      conf, tier: 'high'|'med'|'low'|'trend', agreement,
      tHi, tLo, tMean, gust, opsGust, gustFromEns, rain, slr,
      quality: { k, t } | null,
      blocks: [ { snow, temp, gust, sl } x4 ] | null
    } }
  } ],
  near: { see section 9a } | undefined,
  snowpackObs: {
    snotel: { depth, date, swe, history[] } | null,
    model: { base, mid, summit } | null,
    snotel24: { change, depthNow, hours, at } | null
  }
}
```

## 13. Caching and storage

| Layer | What | Strategy |
|---|---|---|
| Service worker `sf-shell-<VERSION>` | app shell files | stale-while-revalidate; old shell caches deleted on activate |
| Service worker `sf-data-v1` | raw API responses (Open-Meteo, NWS, USDA hosts) | network-first, cache fallback when offline |
| localStorage `sf.cache.v1` | processed `fc` (~190 KB) | written after each successful refresh, read on open |
| localStorage `sf.settings.v1` | `{ zone, windAmber, windRed, view: 'grid', 'near' or 'extended', gridIntro, compare, blockHrs: 6 or 3, spZoom, depthOverride: { depth, zone, date } }` | old view names `daily`/`snowpack` are migrated on load |
| localStorage `sf.nwspoint.v1` | NWS grid lookup | permanent |
| localStorage `sf.hint.v1` | install hint dismissed | permanent |

**Fresh files on update:** the worker registers with `updateViaCache: 'none'`, caches the shell on install with `cache: 'reload'`, and revalidates shell files with `cache: 'no-cache'`, so GitHub Pages' 10-minute HTTP caching can't put old files into a new version's cache.

**Versioning rule:** when shipping changes, bump `APP_VERSION` in `app/app.js` and `VERSION` in `app/sw.js` together. The new shell cache name forces clients to pick up new files (users may need to open the app twice).

## 14. Error handling

- `fetchJSON()` has a timeout (25 s default, 40 s for ensembles, 15 s for snowpack) and throws with the API's `reason` when present.
- All sources run under `Promise.allSettled`. The forecast builds from whatever loaded; the status banner names missing sources.
- If no model or ensemble data loads, the saved forecast stays on screen with an "offline copy" label.
- SNOTEL failure keeps a previous reading up to 2 days old.

## 15. Testing

`tests/run.js` serves `app/` on localhost:8765, intercepts every external request with `tests/mock.js` data, and drives Chromium at 390x844 with touch.

```
npm i -D playwright && npx playwright install chromium
node tests/run.js sum        # Snow total slider: drag both handles, crossing, zone tile tap, totals vs fc.days
node tests/run.js grid       # Grid: columns, base/conf rows, scroll sync, 3-hr expand, Ski Score sheet, Snowpack tab
node tests/run.js ski        # prints all 35 scores + reasons, opens a breakdown, chart markers
node tests/run.js near       # 7-Day Detail: summary, default-open days, expand, 3-hr, compare, switch to Extended
node tests/run.js ok         # Extended list day detail, summit; prints the 35-day table
node tests/run.js sp         # snowpack view, touch scrub, zoom + tap
node tests/run.js override   # manual depth entry, zone scaling, clear
node tests/run.js badmodel   # ECMWF model id rejected -> fallback chain
node tests/run.js nosnotel   # SNOTEL blocked -> model depth and model last-24h fallbacks (also runs the near checks)
node tests/run.js fail       # all network down, no cache
node tests/run.js offline2   # loads once, then offline with saved copy
node tests/run.js accuracy   # Forecast accuracy card from app/data/audit.json
node tests/audit.test.mjs    # auditor unit tests (no network)
node tests/report.test.mjs   # report fetcher unit tests (no network)
node tests/tts.test.mjs      # narration script, timings and MP3 encoding with a stand-in voice (needs ffmpeg)
node tests/fixtures/make-report-audio.mjs && node tests/run.js audio   # player: play, pause, speed, tabs, stop, end, broken file -> phone voice
node tests/parking.test.mjs  # parking log unit tests (no network)
node tests/fixtures/make-parking.mjs && node tests/run.js parking   # Parking tab with 10 made-up days
node tests/run.js report     # Report tab: open/close, sanitizer, text size saved, snow stake
```
Screenshots go to `tests/output/` (not committed). The mocks are shaped from API docs; the live APIs have not been called from the build environment yet.

## 16. Deployment

GitHub Pages via a GitHub Actions workflow: on push to `main`, upload `app/` as the Pages artifact and deploy. The workflow lives in `deploy/github-pages-workflow.yml` and must be copied to `.github/workflows/pages.yml` in the repo (Claude's remote file tools can't write `.github/` on the owner's PC, so the copy is a manual step or done by a local tool). In the repo, set Settings > Pages > Source = **GitHub Actions**. Site URL: `https://<user>.github.io/<repo>/`. All paths in the app are relative, so any repo name works.

## 18. Forecast auditor

Files: `audit/audit.mjs`, `.github/workflows/audit.yml`, `app/accuracy.js`, output `app/data/audit.json`.

**Schedule.** Cron `17 15 * * *` (7:17 AM PST), on manual dispatch, and on pushes that change the auditor or its workflow. Steps: `node tests/audit.test.mjs && node audit/audit.mjs`, then the bot commits `audit/data` and `app/data`. `pages.yml` has a `workflow_run` trigger on "Forecast audit" so the new report deploys.

**Actuals** (`audit/data/actuals.json`). SNOTEL 651 hourly SNWD and PREC, fetched in 31-day chunks from `seasonStart` (2026-11-01). Depth is median-of-3 smoothed. New snow for day D = peak depth during D (through next midnight) minus D-1's last value, floored at 0. A gain of 2" or less with under 0.03" precip is set to 0 (noise). Days with under 12 hourly readings are skipped.

**Forecasts.**
- App snapshots: `buildForecast` from `app.js` (no NWS input), days 0-15, Base `{snow, lo, hi, conf}` plus Mid/Summit snow, saved to `audit/data/forecasts/<YYYY-MM-DD>.json`. Never overwritten.
- Rebuilt history (`audit/data/reconstructed.json`): Previous Runs API (`previous-runs-api.open-meteo.com`), variables `<var>_previous_dayK`, K = 1-7, per model at 1,636 m, run through the app's `snowHour`. Daily sums need 20+ hours. Median across models = forecast, min/max = range, confidence from `confidenceScore(K + 0.5, agreement)`.
- For the same (date, lead), an app snapshot replaces the rebuilt value.

**Scoring** (`CFG` in audit.mjs). Per pair: hit = (f ≥ 1) == (a ≥ 1); inRange = a within [lo − 1, hi + 1]; amount = max(0, 1 − |f − a| / max(4, a)). Score = 100 × (0.4 hit + 0.3 inRange + 0.3 amount). Report groups: headline (1-3, 4-7, 8-15), stormHeadline (same, only pairs with f or a ≥ 1"), buckets 1, 2, 3, 4-5, 6-7, 8-10, 11-15, calibration by confidence tier, season totals at lead 1, last 21 days. Each group has n, rating, hitRate, inRange, amountScore, mae, bias, fromApp.

**Exports for Node.** `app.js` exports `buildForecast, snowHour, confidenceScore, tierOf, RESORT, SNOTEL, DET_MODELS, fetchJSON, fetchDeterministic, fetchEnsemble, upperURL, omParams, localKey, toF, toIn, quantile, median, isNum, clamp`. The auditor sets a minimal `globalThis` so app.js loads without a DOM.

**Known limits.** One station; depth gain undercounts new snowfall; Base zone only; rebuilt history has no ensemble input.

## 19. Report tab and fetcher

Files: `report/fetch-report.mjs`, `app/report.js`, `.github/workflows/pages.yml`, output `app/data/report.json` (git-ignored; built into each deploy).

**Source.** The resort's site is a Next.js app that loads its conditions from its own JSON routes (found 2026-12-22 by watching the page's network calls):
- `https://www.skihood.com/api/weather/report?includeResortInfo=true&includeSnowInfo=true`
  - `data.weather.weatherSkyInfos[type=WEATHER_BULLETIN_OF_THE_DAY]`: short "Today's Report" (HTML)
  - `data.weather.weatherPreviews[title="Weather Report"]`: the long narrative, starts with the post time ("5:12AM:")
  - `data.resort.resortInfos[title=...]`: Surface Conditions, Road Conditions, Avalanche Report, Nordic Center, and terrain gates (Heather Canyon, Cascade, Vista, Private Reserve)
  - `data.snow.snowZones[]`: Base Area and Mid-Mountain fresh snow 12H/24H/48H/7D, total depth, season (each with `countryValue` in inches)
- `https://www.skihood.com/api/weather/webcam`: camera list; "Snowstake" `image` is a JPEG snapshot URL (hdrelay.com, 1920x1080).
- The feed sends no CORS header, so the phone can't read it directly. The camera image loads fine as a plain `<img>`.

**Official links.** `SRC.page` (report), `SRC.cams` (webcam page, https://www.skihood.com/mountain-report/mountain-cams, found 2026-12-25 from the site's "Live Web Cams" links) and `SRC.site` (home page) are the single source; `buildReport` copies them into report.json `links`. `app/report.js` `OFFICIAL` holds the same values as a fallback and only accepts `links` on skihood.com. External links everywhere use `target="_blank" rel="noopener noreferrer"`.

**Fetcher** (`buildReport` is pure and tested). Fetches both routes (3 tries, 20 s timeout, identifying user agent), keeps only the fields above, adds `posted` (regex on the narrative's lead), `hash` (sha1 of the content, not the time) and `fetched`. On failure it copies the live `data/report.json` back with `stale: true` so other deploys never drop it. Outputs `deploy`: always true for push, workflow_run and forced manual runs; for scheduled and plain dispatch runs only when `hash` differs from the live copy. `deploy-pages` is retried once after 45 s (it intermittently fails with "Fetching artifact metadata failed").

**On-time trigger** (added 2026-12-23). GitHub's own scheduler ran these pulls hours late or skipped them (2 of about 17 ran on 12/22). The owner set up a free cron-job.org job that calls `POST https://api.github.com/repos/RyanAutomations/Meadows-Snow-Forecast/actions/workflows/pages.yml/dispatches` with body `{"ref":"main"}`, every 15 minutes from 4:00 AM to 3:45 PM, America/Los_Angeles time (so it follows the clock change). It uses a fine-grained GitHub token limited to this repo with Actions read/write, expiring 2027-12-23; the token lives only at cron-job.org. Live since 2026-12-24 (test run 204). Dispatch runs without `force` deploy only when the report changed; a manual run with `force` always deploys.

**Backup schedule** (`pages.yml` cron, UTC): `40 12`, `10,25,40,55 13`, `10,40 14`, `10 15-23`. That is 4:40 to 6:40 AM then hourly to 3:10 PM in PST; one hour later in local time after the March clock change.

**Client** (`report.js`). `openReport()` adds `body.report-mode` (CSS hides the sticky nav and every other child of `<main>`) and shows `#viewReport`; any other tab except Settings calls `closeReport()`. Feed HTML goes through an allowlist sanitizer (DOMParser; keeps p, strong, b, em, i, br, ul, ol, li, and a with http(s) href; drops script, style, iframe, img, form elements and every attribute; removes empty spacer paragraphs). Text size is `--rep-size` from `settings.reportSize` (default 20). Snow stake `src` = feed URL + `?t=<load time>`, renewed after 5 minutes, on Refresh, or when the app returns to the front.

**Read aloud** (`report.js`, `SAY` state). Web Speech API (`speechSynthesis`), on-device, no network. Queue = the `.rep-today` text, the spoken heading "Weather report.", then each paragraph of `.rep-narr`, split into sentences of at most 240 characters (one utterance each; avoids iOS cutting off long utterances and lets pause / speed changes act quickly). `speakable()` rewrites times ("5:12AM" -> "5:12 AM", "9am-4pm" -> "9 AM to 4 PM"). Voice: first en-US voice named Premium, then Enhanced, then a known iOS voice (Samantha, Ava...), then any local one. Each utterance's `onstart` highlights its paragraph (`.rep-saying`) and scrolls it into view. Speed change cancels and restarts the current sentence. `renderReport()` and `closeReport()` stop speech; `loadReport()` skips re-rendering when the report hasn't changed, so returning to the app doesn't cut speech off. Test mode `speak` swaps in a fake engine.

**Service worker.** Same-origin `/data/` files (report, audit) are network-first with cache fallback, so a new morning report shows on first open. hdrelay.com images are network-first; the last one is kept under the cache key `snowstake-last` for offline.

**Known limits.** The feed is undocumented and can change without notice; the unit tests cover the shape seen on 2026-12-22, and the tab falls back to a "not available" card with a link. GitHub may start scheduled runs late or skip them under load.

## 20. Parking tab and poller

Files: `parking/parking.mjs`, `parking/data/log.json` (committed), `app/parking.js`, output `app/data/parking.json` (git-ignored, built into each deploy).

**Source.** `https://www.skihood.com/api/weather/poi?include=Parking%20Lots` (same site feed as the report; no key, no CORS). `data[0].others[]` per lot: `name` (Main Lot, Nordic Lot, Hood River Meadows Lot, Sunrise Lot, Twilight Lot), `openingStatus` (`OPEN`, `FORECAST` shown as "Standby" on the site, `CLOSED`), `custom_status` (1 open, 2 standby seen), `lastModified` (time of the last change, Pacific offset), `messagePoi` (note, empty so far). No history in the feed.

**Log.** Each poll calls `updateLog()`: for each lot, append `{key, status, cs, msg, at, seen}` when status, note or `lastModified` differ from that lot's last event. `at` = the feed's `lastModified`, so a poll that runs late still records the minute the lot changed. Kept 60 days (plus each lot's latest event). Committed by the workflow as `Parking log <time> [skip ci]` only when it changed; `[skip ci]` stops the commit from triggering another deploy.

**Summary** (`summarize()`): last 14 local days (America/Los_Angeles). Per day and lot: `filled` = first event that day that is full (`CLOSED`, or a note matching /full/i) between 05:00 and 19:00; `reopened` = first non-full event after it. Days before the first logged poll are `tracked: false`. `stats` per lot over tracked days: days filled, average and earliest fill time. `current` = live feed status when the poll worked, else the last logged event.

**Deploy.** `pages.yml` runs the parking poll right after the report pull, on every trigger. Deploys when the report changed or the parking log changed.

**Confirmed 2026-12-23.** A filled lot shows as `CLOSED`, `custom_status` 3, with a note like "At capacity at 8:24AM"; an opened overflow lot gets "Open at 8:54AM". The change stamp can lag the note by 20+ minutes, so `noteMin()` takes the time from the note when it falls between 3 hours before and 5 minutes after the stamp. `reopened` counts only a return to `OPEN` (lots go to `FORECAST` / Standby at the end of the day).

## 21. Report narration (Kokoro) and player

Owner's problems with the phone voice: it sounds robotic, and on iPhone it goes quiet with the Silent switch on or when audio routing flakes, while the highlight keeps moving. ElevenLabs' free tier was checked and ruled out on 2026-12-24 (10k credits a month covers about 4 full reports; free accounts can't use library voices through the API; default voices retire 2026-12-31; free-tier calls from cloud servers can be blocked). Owner chose Kokoro for everything.

**Model.** Kokoro-82M v1.0 (Apache-2.0), ONNX q8 through `kokoro-js` 1.2.1 on the build machine's CPU. Weights download from Hugging Face on first use and are kept in the Actions cache (`report/tts/.model-cache`, key `kokoro-82m-v1.0-onnx-q8`); voice packs ship inside the npm package. Voice `af_bella` (energetic US female; `af_heart` is the smoother top-rated alternative), speed 1.05. Both can be changed with repo variables `KOKORO_VOICE` / `KOKORO_SPEED` (not wired into the workflow yet; edit `TTS` in tts.mjs).

**Script** (`report/tts/tts.mjs`). `paragraphs()` takes each non-empty `<p>` of `today` then `report` (the same paragraphs the tab highlights). `speakable()` fixes times ("5:12AM" -> "5:12 AM", "9am-4pm" -> "9 AM to 4 PM"), spells HRE / HRM, says MHM as "Meadows", and lowercases runs of 3+ ALL-CAPS words. Sentences of up to 240 characters are synthesized one at a time, with 0.18 s between sentences and 0.5 s between paragraphs, and a spoken "Weather report." heading. Each paragraph's start/end time is recorded. ffmpeg normalizes loudness (-16 LUFS) and encodes mono 24 kHz MP3 at 56 kbps (about 0.4 MB a minute).

**Caching and limits.** `narrationHash` = sha1 of model, voice, speed, pauses and the full script. `tts.mjs check` fetches the live `report.json`; if its `audio.hash` matches, it copies the live MP3 into this deploy (no model, no install). Otherwise `need=true` and the workflow runs `npm ci`, the tts tests, and `tts.mjs generate` (14 minute timeout, continue-on-error). A failure writes `audioFailed: {hash, at, error}` and drops `audio`; later checks skip that hash unless the report changes or a manual run sets `force`. First day (12/24): 3 recordings of 5:15 to 6:27, 4 to 6.5 minutes each to build, 2.1 to 2.6 MB.

**report.json `audio`.** `{hash, src: "data/report-audio.mp3?v=<hash>", duration, voice, speed, paras, segments: [{p, start, end}], generated}`. The `?v=` query makes each new recording a new URL.

**Player** (`app/report.js`, `PLAY`). One `new Audio()` (`preload="none"`, `playsinline`). Inside the tap: `navigator.audioSession.type = 'playback'` when supported, set `src` if changed, `playbackRate`, `play()`; a rejected `play()` or an `error` event marks that hash failed, resets the UI and shows "Couldn't play the recording. Tap Listen for the phone's voice." (the phone voice must also start from a tap, so it isn't started automatically). `waiting` shows "Loading...". `timeupdate` drives the highlight: the last segment whose start is before the current time; if the page's paragraph count doesn't match `audio.paras`, time is spread across paragraphs by text length. Stop = pause and `currentTime = 0`. Speeds 1, 1.25, 1.5 (`settings.reportRate`). Media Session metadata and play / pause / stop handlers for the lock screen. The recording continues across tabs and redraws; the phone voice stops when you leave the tab.

**Service worker.** `.mp3` requests are not intercepted (iOS asks for byte ranges, which a cache can't serve reliably), so the recording needs a connection; everything else in the tab works offline.

## 17. Known risks and unverified items

- Open-Meteo model ids (`ecmwf_ifs` 9 km) taken from docs; fallback chain covers rejection.
- NOAA plans to retire HRRR in favor of RRFS; `gfs_seamless` should follow whatever Open-Meteo blends in.
- Global models under-resolve Mt. Hood's terrain; big orographic storms may read low. A calibration multiplier is on the backlog.
