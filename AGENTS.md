# AGENTS.md: Standing instructions for AI assistants (mirror of CLAUDE.md)

This folder is the **single source of truth** for the Meadows Snow Forecast iPhone PWA. Do not rely on chat history.

## Before making any change

1. Read `PROJECT_SPEC.md` (what the app must do).
2. Read `ARCHITECTURE.md` (how it works: sources, endpoints, math, data structures, caching).
3. Read `CHANGELOG.md` (what's been built, decisions, open items).

## While working

- **Disk first, chat second.** Write and edit files in this folder. Don't paste large code blocks into chat. Keep chat replies short: which files changed, and any decision needed from the owner.
- Deployable code lives in `app/`. Keep it static: vanilla HTML/CSS/JS, no build step, no frameworks, no CDN runtime dependencies.
- **Free public data only.** No paid APIs, no API keys, no user-configured secrets.
- **Units:** snow in inches, temps °F, wind mph, snow/freezing levels in feet.
- **iPhone portrait first:** 448 px max width, 44 px tap targets, safe-area padding, test at 390x844.
- Keep the snowpack chart rules from `PROJECT_SPEC.md` section 8 (truncated axis, base slice 15-25%, true values in labels and tooltips).
- When shipping a change to `app/`, bump `APP_VERSION` in `app/app.js` and `VERSION` in `app/sw.js` together.
- Run the offline tests in `tests/` (see `ARCHITECTURE.md` section 15) after changes to `app/`.

## After every meaningful change (feature, fix, or design decision)

Update, in the same session:
- `CHANGELOG.md`: new entry at the top, and refresh "Next steps / open items".
- `PROJECT_SPEC.md`: if behavior, UI, or requirements changed.
- `ARCHITECTURE.md`: if sources, endpoints, math, constants, data structures, caching, or file layout changed.
- `README.md`: if deploy, install, or test steps changed.
- Keep `AGENTS.md` and `.cursorrules` in sync with this file if these rules change.

## Writing style (docs and UI copy)

Plain, direct language. No em dashes. No hype words. Prefer numbers to adjectives. Vary bullet lengths.
