# Meadows Snow Forecast

iPhone web app (PWA) with a snowfall forecast for Mt. Hood Meadows by elevation (Base 5,366 ft at the main lodge, Mid 6,540 ft at the top of Mt. Hood Express, Summit 7,300 ft at the top of Cascade Express), 35 days out with a confidence score on every day, in three views: **Grid** (30-day matrix by elevation, like Snow-Forecast.com's), **7-Day Detail** (6-hr or 3-hr blocks with precip type, snow level, wind chill, gusts and snow quality) and **Extended Outlook** (snowpack chart and 35-day list). Free public data only, no API keys.

- Product spec: `PROJECT_SPEC.md`
- How it works: `ARCHITECTURE.md`
- History and next steps: `CHANGELOG.md`
- AI assistant rules: `CLAUDE.md` (mirrored in `AGENTS.md`, `.cursorrules`)

## Deploy to GitHub Pages

1. Create a new **public** repository on GitHub (for example `meadows-snow`).
2. Push this whole folder to the `main` branch. (Or on github.com: Add file > Upload files, and drag in everything including the `app`, `tests`, `docs` and `deploy` folders.)
3. Add the deploy workflow. The template is `deploy/github-pages-workflow.yml`; GitHub only runs it from `.github/workflows/`. Either copy it to `.github/workflows/pages.yml` before pushing, or on github.com click **Add file > Create new file**, type the name `.github/workflows/pages.yml`, paste the template's contents, and commit.
4. In the repo: **Settings > Pages > Build and deployment > Source: GitHub Actions**.
5. The workflow publishes the `app/` folder. Check the **Actions** tab; when it's green, the site is at `https://<your-username>.github.io/<repo-name>/`.

If you already uploaded the earlier zip to a repo with Pages set to "Deploy from a branch", switch the source to GitHub Actions as in step 3.

## Install on iPhone

Open the site in Safari, tap **Share > Add to Home Screen > Add**. After an update, open the app twice to load the new version.

## Run it locally

Any static server pointed at `app/`, for example: `npx serve app` or `python -m http.server -d app 8000`, then open http://localhost:8000.

## Offline tests

```
npm i -D playwright
npx playwright install chromium
node tests/run.js grid
node tests/run.js near
node tests/run.js sp
```
Other modes and details: `ARCHITECTURE.md` section 15. Screenshots land in `tests/output/`.

## Forecast accuracy audit

A GitHub Action (`.github/workflows/audit.yml`) runs every morning. It saves the day's forecast, pulls measured snow from SNOTEL, scores past forecasts, and writes `app/data/audit.json`, which the app shows in the "Forecast accuracy" card. To run it by hand: `node audit/audit.mjs` (Node 22). Tests: `node tests/audit.test.mjs`. Details in `ARCHITECTURE.md` section 18.

## Mountain report

The report's narration (Listen button) is recorded during the deploy with the free Kokoro voice model (`report/tts/`), only when the report text changes. Tests: `node tests/tts.test.mjs` (needs ffmpeg) and `node tests/fixtures/make-report-audio.mjs && node tests/run.js audio`.

The Report tab shows Mt. Hood Meadows' own morning conditions report. The Pages deploy workflow pulls it early each morning (`report/fetch-report.mjs`) and builds it into the site as `data/report.json`; it is not committed. Tests: `node tests/report.test.mjs` and `node tests/run.js report`. Details in `ARCHITECTURE.md` section 19.

## Parking log

The Parking tab shows each lot's status and when lots filled over the last 14 days. The resort only publishes current status, so the deploy workflow (`parking/parking.mjs`) logs every change to `parking/data/log.json` and commits it. Tests: `node tests/parking.test.mjs`, and `node tests/fixtures/make-parking.mjs && node tests/run.js parking`. Details in `ARCHITECTURE.md` section 20.

## Data credits

Open-Meteo.com (CC BY 4.0), NOAA National Weather Service, USDA NRCS SNOTEL.
