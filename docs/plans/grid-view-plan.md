# Plan: Forecast Grid view (proposed v1.5.0)

Status: **built in v1.5.0 (2026-11-30).** The owner's answers: new view; scroll out to 30 days; elevations = main lodge (5,366), top of Mt. Hood Express (6,540), top of Cascade Express (7,300), applied app-wide; °F only, no toggle; default bottom tab bar. The current behavior is documented in `PROJECT_SPEC.md` 7.0 and `ARCHITECTURE.md` 9c; this file is kept as the original plan.
Reference: `docs/reference/forecast-grid-reference.png` (the owner's screenshot of the Snow-Forecast.com app, Mt Hood Meadows, 2026-11-29).

## 1. What the reference shows (top to bottom)

1. Header: resort name, three round icon buttons on the right.
2. Pill row: `16 days` (selected), `Webcams`, `Report`, `Latest`.
3. **Elevation precip grid:** 3 rows (7300 / 5912 / 4524 ft) x one column per day, each day split into 3 small bars (AM / PM / night). Pink = snow, blue = rain, bar height = amount. A white rounded box marks the days currently visible in the matrix below. Legend under it.
4. **Detail matrix:** sticky left label column; 3 columns per day (AM, PM, night) under day headers ("Mon 30"), with an expand button per day; rows:
   - weather icon
   - wind: number in a circle, colored by speed (white 9, green 12-22, yellow 31), with an arrow showing direction
   - New snow (in), pink numbers, with a small gray bar under each showing amount
   - Rain (in), blue
   - Max °F (light cyan band), Feels °F (blue band), shades darker as it gets colder
   - Humid %
   - Freeze ft (purple numbers)
   - °C / °F toggle in the label column
5. Bottom tab bar: Search, Maps, MyResorts, Alerts, Finder.

## 2. Approach

Keep the same structure and dense, scannable layout, filled with our data. Build it with our own visuals, without copying their app: our own SVG weather icons, our own colors close to the current app's dark theme, no Snow-Forecast logo or branding, and the same "pink = snow, blue = rain" convention (a common one).

### 2.1 Where it lives

New third view, **Grid**, made the default. Top pills replace the current two-button switcher:

`Grid` | `7-Day` | `Outlook`

Bottom tab bar (only things the app actually does, no dead buttons):

`Forecast` (the three views) | `Snowpack` (Outlook view scrolled to the chart) | `Alerts` (NWS alerts + forecaster notes) | `Settings`

### 2.2 Time columns

- 3 periods per day, like the reference: **AM 6a-12p, PM 12p-6p, night 6p-6a** (night runs into the next morning, so "night" snow = what's there at first chair).
- **Days 1-16** from hourly model data (extend the `fc.near` hourly store from 7 to 16 days; saved forecast grows from about 130 KB to about 250 KB).
- **Days 17-35** (optional, see question 2) as one column per day from the ensembles, grayed as Trend.
- Tap a day header's expand button to split that day into 3-hr columns.
- **Ski Score badge in each day header** next to the date (e.g. `Mon 30 [8.8]`), colored by tier; tapping it opens the same breakdown sheet used elsewhere (`skiScore()`, built in v1.4.0).
- Columns about 64 px wide; the matrix scrolls sideways with the label column pinned. The elevation grid scrolls in sync, and its white box tracks which days are on screen. Tapping a day in the elevation grid jumps the matrix there.

### 2.3 Elevation grid

Rows are our zones, **7,300 / 6,200 / 4,950 ft** (Summit / Mid / Base), not the reference's 5,912 / 4,524 ft (see question 3). Bars per period scaled to the largest period in view; pink snow on top of blue rain when a period is mixed.

### 2.4 Matrix rows (selected zone; zone tabs stay)

| Row | Our data |
|---|---|
| Weather icon | Open-Meteo `weather_code` + `cloud_cover` (new hourly vars) -> our SVG set: clear, partly cloudy, cloudy, snow, heavy snow, mix, rain, fog; night variants |
| Wind badge | Sustained zone wind (existing) in a circle, arrow from `wind_direction_10m` (new) or free-air direction. Colors tied to our thresholds: white < 15, green 15-29, yellow 30-34, orange 35-49 (caution), red 50+ (lift holds) |
| **New snow (in)** | Existing per-period model median, scaled to the day total, one decimal like the reference, with a gray amount bar |
| **Cumulative base (in)** *(new)* | Projected depth at the end of each period: start depth (your entry > SNOTEL > model) + settled new snow - melt - rain loss, run hour by hour. Pink layered icon. Shown with one decimal as you asked (note: the starting depth is only good to about +/- 2-5", so the decimal shows the change, not real precision) |
| **Confidence % (new)** | Per-period: same formula as today, using the period's lead time (hours) for the prior and that day's model/ensemble agreement. Green gauge icon; number colored by tier (High / Medium / Low / Trend) |
| Rain (in) | Existing per-period rain at the zone |
| Max °F | Period max temp, light cyan band shading darker as it gets colder |
| Feels °F | Wind chill (existing NWS formula), blue band |
| Humid % | Open-Meteo `relative_humidity_2m` (new hourly var), period mean |
| Freeze ft | Freezing level, period mean, purple numbers |

Row order: icon, wind, New snow, Cumulative base, Confidence, Rain, Max, Feels, Humid, Freeze (matches your request: base and confidence right under new snow).

### 2.5 °C / °F toggle

Add it as asked (default °F). This changes the spec rule "always °F": temperatures and freeze level would convert (°C and meters) only in the Grid; snow stays in inches. See question 4.

### 2.6 Data changes

- Deterministic call adds `weather_code, cloud_cover, relative_humidity_2m, wind_direction_10m` (no new sources, still free, no keys).
- `fc.near` extended to day 16 and gains `wcode`, `cloud`, `rh`, `wdir` medians (weather code by most common value across models).
- Cumulative base computed at render time from the existing snowpack constants, but per hour instead of per day.

### 2.7 Files

- `app/index.html`: new pills, Grid view markup, bottom tab bar.
- `app/app.js`: data additions, `renderGrid()`, icon set, scroll sync, per-period base/confidence.
- `app/styles.css`: grid styles, sticky column, tab bar with safe-area padding.
- Docs: `PROJECT_SPEC.md` (new view, row definitions), `ARCHITECTURE.md` (new vars, period logic, base-per-hour), `CHANGELOG.md`.
- Tests: new `grid` mode (render, horizontal scroll sync, day expand, °C toggle) at 390x844.

## 3. Open questions

1. Grid as a **third view and the default** (recommended), or replace 7-Day Detail?
2. Show days **17-35** as daily trend columns after the 16 days of AM/PM/night (recommended), or stop at 16 like the reference?
3. Elevation rows at **our zones 7,300 / 6,200 / 4,950** (recommended, matches the rest of the app), or the reference's 7,300 / 5,912 / 4,524?
4. **°C/°F toggle**: add it (Grid only), or skip it and keep the app °F-only?
5. Bottom tab bar contents OK (Forecast, Snowpack, Alerts, Settings)?
