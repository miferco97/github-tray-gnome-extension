# Agent Instructions

## About This Project
- Fork of [github-tray by Andrea Debernardi](https://github.com/debba/github-tray-gnome-extension)
- Modified to use `gh` CLI for authentication instead of storing tokens in GSettings
- UUID: `github-tray@miferco97`

## Architecture
- All GitHub API calls go through `gh api` subprocess calls (see `githubApi.js`)
- No tokens are stored in GSettings — authentication is delegated to `gh` CLI (system keyring)
- Username is auto-detected from `gh api /user`, not configured in settings
- Enterprise support uses `--hostname` flag on `gh` commands
- The `_getHostname()` helper extracts the hostname from the enterprise URL setting

## Code Style Guidelines

### Comments
- All code comments must be written in English
- This applies to all source code files (JavaScript, CSS, etc.)

## Project Structure
- `githubApi.js` — API layer wrapping `gh api` / `gh api graphql` subprocess calls
- `extension.js` — Main extension entry point, orchestrates managers
- `ui.js` — All GNOME Shell UI (tray menu, accordions, repo/notification/workflow items)
- `prefs.js` — GTK preferences window (settings, gh auth status check)
- `notificationManager.js` — GitHub notification polling and desktop notifications
- `workflowManager.js` — GitHub Actions workflow run monitoring
- `refreshManager.js` — Periodic refresh timers
- `changeDetector.js` — Detects repo/follower changes between polls, sends desktop notifications
- `utils.js` — Shared utilities (number formatting, relative time, change detection)
- `schemas/` — GSettings schema (no token/username keys)

## Key Constraints
- Requires `gh` CLI installed and authenticated (`gh auth login`)
- Targets GNOME Shell 45–49
- All async GIO operations use callback-based Promise wrappers (not promisified `_async` methods) for compatibility
