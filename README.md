# First Played (Millennium Plugin)

Tracks and displays the earliest known play date (`dd/MM/yyyy`) for each game in your Steam library.

## How it works
Steam does not store a native `first_played` timestamp—only `last_played`. This plugin records the earliest timestamp it finds between:
1. Earliest unlocked achievement date (`SteamClient.Apps.GetMyAchievementsForApp`).
2. Earliest observed `rt_last_time_played` from Steam's `appStore`.

Records are saved locally in `backend/first_played.json` and never overwritten by a later date.

## Features
- Badge styled with Graphite's `--gr-*` CSS tokens (with Gruvbox fallbacks).
- Hover tooltip showing whether the date came from an unlocked achievement or `last_played`.
- Millennium sidebar panel with **View Stats** and **Clear**.

## Install
Copy or clone this repository into:
```bash
~/.local/share/millennium/plugins/first-played
```
Restart Steam, then enable **First Played** under **Millennium → Plugins**.
