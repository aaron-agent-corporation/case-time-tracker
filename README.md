# Case Time Tracker

A small desktop app for a law office to track time by case. Each case is simply a folder in a shared location (a network drive, Dropbox, OneDrive, and so on). Pick a case from the window or the menu bar / system tray, start the timer, and stop it when you are done; the app saves the entry and keeps a `Time Ledger.xlsx` spreadsheet in that case folder up to date for the reviewers. Nothing is sent over the internet: all data lives in your shared folders and on your own computer.

## Install

The app is not code-signed, so macOS and Windows will warn that it comes from an unidentified developer. This is expected.

### Mac

1. Open the `.dmg` (`Case Time Tracker-0.1.0-arm64.dmg` for Apple silicon Macs, `Case Time Tracker-0.1.0.dmg` for Intel Macs).
2. Drag **Case Time Tracker** into **Applications**.
3. First launch only: in Applications, right-click the app and choose **Open**, then click **Open** in the dialog. If that option is not offered, try to open the app once, then go to **System Settings > Privacy & Security**, scroll to the message about Case Time Tracker and click **Open Anyway**.

### Windows

1. Run `Case Time Tracker Setup 0.1.0.exe`.
2. If Windows SmartScreen says "Windows protected your PC", click **More info**, then **Run anyway**.
3. Follow the installer (you can choose the install folder).

## First run

1. Enter your name and initials. Initials identify your entries and must be unique in the office.
2. Add a case location: choose the folder whose sub-folders are your cases (for example `Clients`). Add as many locations as you need.
3. The first person to add a location creates the office settings file (`.timeledger-office.json`) there and becomes a reviewer. Everyone else who adds the same location joins the office automatically. If your office file lives somewhere else, choose it in Settings.
4. Sub-folders that are not cases (for example `_Admin`) can be excluded in Settings.
5. Pick a case and start the timer. When you stop, the app asks for a description. Spans under one minute are discarded as accidental clicks; use a manual entry for anything shorter.

Reviewers can see everyone's time, edit other people's entries (the history keeps every version), set the billing rule (increment, rounding, minimum) and rebuild all ledgers.

## Where the data lives

- **In each case folder** (shared): `Time Ledger.xlsx`, a generated spreadsheet (columns: Date, Timekeeper, Start, End, Actual (h:mm), Billed (hrs), Description, with billed totals per timekeeper at the top) and a hidden `.timeledger/` folder holding one change-log file per install (`log-<INITIALS>-<installId>.json`). Both are created only once time exists for that case. Do not edit the spreadsheet by hand; it is regenerated. If it is open in Excel the app retries every 30 seconds until it can save.
- **At the root of a case location** (shared): `.timeledger-office.json`, the office settings (reviewers, billing rule).
- **On your computer only**: local settings and a backup of your own entries, in the app's data folder (`~/Library/Application Support/Case Time Tracker` on Mac, `%APPDATA%\Case Time Tracker` on Windows).

## Build

Requires Node.js and `npm install`.

```
npm test             # unit and end-to-end tests
npm run typecheck
npm run dev          # run the app in development
npm run dist:mac     # .dmg for arm64 and x64, in dist/
npm run dist:win     # NSIS installer (x64), in dist/
```

`npm run dist:win` also works on a Mac (no Wine needed) because the installer is unsigned. Installers are written to `dist/`, which is not committed. Icons are in `build/` (`icon.png` is the app icon, `trayTemplate*.png` the macOS menu bar icon).
