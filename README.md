# First Played — Millennium Plugin for Steam

Displays the earliest known date you played each game directly inside Steam's Library Play Bar, right next to **Last Played** and **Play Time**.

Built for [Millennium](https://steambrew.app/) v3.x (`backendType: "lua"`). Zero external network requests, zero DOM `MutationObserver` overhead.

---

## Why This Exists

Steam's client only tracks `Last Played` (`rt_last_time_played`) and total playtime—every time you launch a game, its previous play timestamp is overwritten. **First Played** preserves your earliest play date per game and reconstructs retroactive dates for older games using your unlocked Steam achievement timestamps.

## Features

- **Retroactive Achievement Backfill:** Queries `SteamClient.Apps.GetMyAchievementsForApp` and compares your earliest unlocked achievement timestamp (`rtUnlocked`) against `rt_last_time_played`, locking in whichever date is earlier.
- **Monotonic Local Persistence:** Saved timestamps in `first_played.json` are only updated if an even earlier timestamp is discovered—never overwritten by future play sessions.
- **Native Play Bar Integration:** Resolves Steam's live CSS modules dynamically via `MILLENNIUM_API.findClassModule` (surviving Steam UI updates without hardcoded hashed selectors) and mounts into both the in-page Play Bar and sticky scrolled Play Bar. Falls back cleanly to a hero card if a custom skin hides `GameStatsSection`.
- **Event-Driven Navigation:** Hooks directly into `SteamUIStore.WindowStore.MainWindowInstance.m_history.listen` so switching games in both default Steam and custom layouts (including **Graphite 2.0**) updates immediately with ~0% idle CPU/RAM usage.
- **Configurable Date Formats:** Switch live between `DD/MM/YYYY`, `YYYY-MM-DD` (ISO), and `System Locale` from Millennium's plugin settings.
- **Theme Friendly:** Adapts to **Graphite** (`--gr-*` tokens) with warm Gruvbox dark fallbacks.

---

## Installation

### Via Millennium / Git

Clone or extract this folder into your Millennium `plugins` directory:

- **Linux:**
  ```bash
  git clone https://github.com/alaskaquefalta/millennium-first-played.git \
    ~/.local/share/millennium/plugins/first-played
  ```
- **Windows:**
  ```powershell
  git clone https://github.com/alaskaquefalta/millennium-first-played.git `
    "$env:ProgramFiles(x86)\Steam\plugins\first-played"
  ```

Restart Steam, open **Steam → Millennium → Plugins**, and enable **First Played**.

---

## Configuration & Data Storage

Open **Millennium → First Played** in the sidebar to:
- Change the displayed **Date Format** (`DD/MM/YYYY`, `YYYY-MM-DD`, or `System Locale`).
- **View Stats** (total tracked games, how many came from retroactive achievement dates, and earliest recorded play date).
- **Clear** saved records.

All data stays strictly local in `first_played.json` inside the plugin directory (excluded from Git via `.gitignore`). Hover over the **First Played** stat on any game page to see whether the date came from your earliest unlocked achievement or play session history.

---

## License

[MIT](./LICENSE)
