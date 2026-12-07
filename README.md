# Case Time Tracker

A small desktop app for a law office to track time by case, on Mac and Windows.

Each case is simply a folder in a shared location, such as a network drive, Dropbox or OneDrive. You click a case to start a timer and stop it when you're done. When you stop, the app asks what you worked on, saves the entry, and keeps a `Time Ledger.xlsx` spreadsheet in that case folder up to date.

**Nothing is sent over the internet.** The app doesn't connect to any service, account or practice-management system. Everything lives in your shared folders and on your own computer.

| | |
|---|---|
| **Status** | Version 0.1.0. Used and tested on macOS. **The Windows build has not yet been run on a Windows PC.** See [Windows: install and test](docs/WINDOWS-TESTING.md). |
| **Platforms** | macOS (Apple silicon and Intel), Windows 10/11 (64-bit) |
| **Easiest setup** | Paste [this prompt](#easiest-let-an-ai-assistant-set-it-up) into an AI assistant such as Claude, and it sets the app up with you |
| **Download** | [Releases](https://github.com/aaron-agent-corporation/case-time-tracker/releases) |

### How this was built

An attorney built this app by describing it to Claude Code, Anthropic's AI coding assistant, in plain English, without writing any code. Claude asked questions, designed it, wrote it, tested it and published it here. The attorney tried each version and asked for changes in their own words.

The whole conversation is in **[docs/build-conversation.md](docs/build-conversation.md)**, from the first request ("I'm an attorney and I would like to have a simple time tracking app…") to this page. It's included to show how little it takes to get working, tested software built for your own practice. It took one evening and the next morning. A client's name and other private details were replaced before it was published.

---

## Contents

- [What it does](#what-it-does)
- [Install](#install)
- [Set up your office](#set-up-your-office)
- [Everyday use](#everyday-use)
- [Reviewers, billing and edits](#reviewers-billing-and-edits)
- [Shared and network drives](#shared-and-network-drives)
- [Where the data lives](#where-the-data-lives)
- [Settings](#settings)
- [Troubleshooting](#troubleshooting)
- [Future development](#future-development)
- [Building from source](#building-from-source)
- [Project layout](#project-layout)
- [License](#license)

---

## What it does

- **Cases come from your folders.** Point the app at the folder whose sub-folders are your cases (for example `Clients`). Every sub-folder becomes a case. New folders show up on their own. You can add more than one location, such as a network drive and a Dropbox folder.
- **One click to start, one to stop.** Start a timer from the main window or from the menu bar (Mac) or system tray (Windows). Clicking another case switches the timer and saves the time spent on the first case.
- **A description when you stop.** The app asks what you worked on. Spans under one minute are discarded as accidental clicks.
- **A ledger in every case folder.** `Time Ledger.xlsx` lists each entry with date, timekeeper, start, end, actual time, billed hours, description and any edit, with billed totals per person at the top. It is rebuilt automatically.
- **Forgotten timers are caught.**
  - **Away from the computer:** the app asks whether to keep that time, discard the idle part, or stop the timer when you went idle.
  - **Running for hours:** it asks whether you're still working.
  - **Asleep or shut down:** it asks when you actually stopped.
- **Several people, one office.** Everyone in the office installs the app and points it at the same shared folder. Each person's time is kept separately and shown under their name.
- **Reviewers.** A reviewer can see and correct everyone's time and set the billing rule. Every change after an entry is created is recorded with who made it and when, and the full history of each entry is kept.
- **My Time.** Shows your time, or a reviewer's view of anyone's, by day for any date range. You can export it to Excel.
- **Works when the drive doesn't.** If a shared drive is offline or stops responding, the timer keeps working and time is saved on your computer. It's written to the case folder when the drive comes back.

---

## Install

### Easiest: let an AI assistant set it up

Copy the prompt below and paste it into an AI assistant that can work on your computer, such as Claude Code in the Claude desktop app. It checks what it can do, downloads the right installer, installs the app, asks you the setup questions one at a time and walks you through first use.

A chat-only assistant (one that can't download files or run anything) can still use the same prompt to walk you through each step by hand. The app itself needs no accounts, connectors or integrations.

```text
Please install and set up Case Time Tracker on this computer for me.

About the app: a free desktop time tracker for law offices, for Mac and Windows. Each sub-folder of a
"cases" folder is a case. I click a case to time it, and the app keeps a Time Ledger.xlsx in each case
folder. It needs no accounts, internet services, connectors or integrations. Project page and full
instructions: https://github.com/aaron-agent-corporation/case-time-tracker (read its README first).

1. Check what you can do here. Installing needs someone to download a file and open it on this
   computer. If you can't do that yourself, don't stop: walk me through each step one at a time and
   wait for me to say it's done. Tell me which way we're doing it.

2. Find out what this computer is: a Mac with Apple silicon, a Mac with Intel, or Windows (64-bit).
   Tell me what you found.

3. Download the matching installer from the latest release:
   https://github.com/aaron-agent-corporation/case-time-tracker/releases/latest
   - Mac with Apple silicon: Case.Time.Tracker-<version>-arm64.dmg
   - Mac with Intel:         Case.Time.Tracker-<version>.dmg
   - Windows:                Case.Time.Tracker.Setup.<version>.exe

4. Install it. The app isn't signed by Apple or Microsoft, so the system will warn about it the first
   time. Don't click through security warnings for me; tell me exactly what to click.
   - Mac: copy Case Time Tracker into Applications. The first launch is blocked; I allow it in
     System Settings > Privacy & Security > Open Anyway. If macOS says the app "is damaged", ask me
     before running: xattr -cr "/Applications/Case Time Tracker.app"
   - Windows: run the installer. If "Windows protected your PC" appears, I click More info > Run
     anyway. The Windows version hasn't been tested yet: tell me so, and point me to
     docs/WINDOWS-TESTING.md in the project.

5. Before I open the app, ask me these one at a time:
   - My name and initials. Initials must be unique in my office.
   - Which folder holds my case folders (each sub-folder is one case), and whether it's shared
     (network drive, Dropbox, OneDrive) or only on this computer. If coworkers will use the app too,
     we must all use the same shared folder.
   - Whether I'm the first in my office to set this up (I become a reviewer) or joining an office
     that already uses it.
   - Any sub-folders that aren't cases, such as _Admin or Forms.
   - How we bill: the increment (6 minutes = 0.1 hour), round up or to the nearest, and any minimum.
   Check that the folder exists and that I can open it. Don't create, move, rename or delete anything
   in my case folders, and don't open any client files.

6. Have me open the app and guide me through it screen by screen with my answers: name and initials,
   Add case folder, then Settings > Case Locations (untick folders that aren't cases), Settings >
   Office (billing rule, if I'm the first) and Settings > Timers > Launch at login if I want it to
   start automatically.

7. Have me make one test entry: start a timer on a case, stop it after at least a minute, type a
   description and check that it appears. Then show me how to delete it.

8. Finish with a short summary: what's set up, where my time is saved, and what's left, such as
   setting up coworkers on their own computers with the same shared folder.
```

### By hand

Download the installer for your computer from [Releases](https://github.com/aaron-agent-corporation/case-time-tracker/releases).

| Computer | File |
|---|---|
| Mac with Apple silicon (M1 or later) | `Case.Time.Tracker-0.1.0-arm64.dmg` |
| Mac with an Intel processor | `Case.Time.Tracker-0.1.0.dmg` |
| Windows 10/11, 64-bit | `Case.Time.Tracker.Setup.0.1.0.exe` |

The app isn't signed with an Apple or Microsoft developer certificate, so both systems warn that it comes from an unidentified developer the first time. That is expected. The steps below get past it once; after that the app opens normally.

#### Mac

1. Open the `.dmg` and drag **Case Time Tracker** into **Applications**.
2. Double-click the app in Applications. macOS blocks it the first time; click **Done** (or **OK**).
3. Open **System Settings → Privacy & Security** and scroll down to the message about Case Time Tracker.
4. Click **Open Anyway** and confirm. The button appears only after that first blocked attempt, and only for about an hour. On older macOS versions, right-clicking the app and choosing **Open** also works.
5. If macOS says the app "is damaged and can't be opened", the download was quarantined. Open **Terminal** (Applications → Utilities) and run:

   ```bash
   xattr -cr "/Applications/Case Time Tracker.app"
   ```

   Then open the app normally.

The app's icon appears in the menu bar at the top of the screen. While a timer runs, the case name and elapsed time show next to it.

#### Windows

1. Run `Case.Time.Tracker.Setup.0.1.0.exe`.
2. If **"Windows protected your PC"** appears, click **More info**, then **Run anyway**.
3. Follow the installer. It installs for the current user only (no administrator rights needed), and you can choose the folder.

The app's icon appears in the system tray at the bottom right of the screen. If it isn't visible, click the **^** arrow to show hidden icons; you can drag it onto the taskbar to keep it in view. Hovering over it shows the running case and elapsed time.

> **Windows has not been tested yet.** Before giving the Windows installer to anyone, have someone follow [docs/WINDOWS-TESTING.md](docs/WINDOWS-TESTING.md) on a Windows PC.

### Uninstall

- **Mac:** quit the app from its menu bar icon, then drag it from Applications to the Trash.
- **Windows:** Settings → Apps → Case Time Tracker → Uninstall.

Uninstalling doesn't touch the time records in your case folders. Your local settings and backup stay in the app's data folder (see [Where the data lives](#where-the-data-lives)) until you delete it.

---

## Set up your office

### The first person (becomes a reviewer)

1. Open the app and enter your **name** and **initials**. Initials identify your entries and must be unique in the office.
2. Click **Add case folder…** and choose the folder whose sub-folders are your cases, for example `Z:\Clients` or `Dropbox/Clients`.
3. Because no office settings exist yet, the app creates `.timeledger-office.json` in that folder and makes you a **reviewer**.
4. Optional: in **Settings → Office**, set the billing rule (increment, rounding and minimum).
5. Optional: in **Settings → Case Locations**, untick sub-folders that aren't cases, such as `_Admin` or `Forms`.

### Everyone else

1. Make sure the shared folder is available on your computer. Share it the usual way (network drive, Dropbox, OneDrive); the app does not share folders itself.
2. Install the app, enter your name and initials, and add the **same** case folder.
3. The app finds the office settings and joins you as a **timekeeper**. A reviewer can make you a reviewer in **Settings → Office → Timekeepers and reviewers**.

If the office settings file is kept somewhere other than the case folder, choose it in **Settings → Office**.

> **Note:** name and initials can be changed only until you record your first time on that computer.

---

## Everyday use

### Track time

- **Start:** click a case in the main window, or pick it under **Recent cases** in the menu bar or tray menu.
- **Switch:** click another case. The time on the first case is saved and the new timer starts.
- **Stop:** click **Stop** in the window or in the menu bar/tray menu.
- **Describe:** when a timer stops, type what you worked on. You can leave it blank and fill it in later from the case.

Spans shorter than one minute are discarded. For anything shorter, or for time you forgot to track, use **Manual entry** (on the case list) or **Add manual entry** (inside a case).

### Look at a case

Click a case's name to see all its entries: date, start, time and description. From there you can **Edit**, **Delete** or see the **History** of an entry. Entries you're not allowed to change are shown without those buttons.

### My Time

**My Time** shows time by day for any date range, with actual and billed totals. Reviewers can choose one person or **Everyone**; each entry shows whose time it is and any edit. **Export** saves the range as an Excel workbook.

### Timer questions

| Situation | What the app asks |
|---|---|
| You've been away from the computer longer than the idle limit (15 minutes by default) | Keep the time, discard the idle part (the timer keeps going from now), or stop the timer when you went idle |
| A timer has run longer than the long-running check (3 hours by default) | Are you still working? If not, when did you stop? |
| The computer slept, shut down or the app was closed for a long time with a timer running | When did you actually stop? You can also discard the time |

### The menu bar / tray

- **The icon.** On Mac it shows the running case and elapsed time. On Windows, hover over it to see them.
- **The menu.** It holds **Stop**, your recent cases, **Open window** and **Quit**.
- **Closing the window** leaves the app running in the menu bar or tray. Use **Quit** to exit.
- **If a menu action fails** (for example the computer's disk is full), the window opens and the message bar at the top says why.

---

## Reviewers, billing and edits

| | Timekeeper | Reviewer |
|---|---|---|
| Record time | ✓ | ✓ |
| Edit or delete own time | ✓ | ✓ |
| Edit or delete anyone's time | | ✓ |
| See everyone's time in My Time | | ✓ |
| Set the billing rule | | ✓ |
| Make others reviewers | | ✓ (the last reviewer can't be removed) |
| Rebuild all ledgers | | ✓ |

**Billing rule.** Set in Settings → Office:
- **Increment:** for example 6 minutes, which is 0.1 hour.
- **Rounding:** **Round up** or **Round to nearest**.
- **Minimum:** an optional minimum billed time.

Actual time is always kept; billed hours are calculated from it.

**Edits are always visible.**
- Typing the description when a timer stops is part of creating the entry and doesn't count as an edit.
- Any later change does count, including rewording a description. It shows who made it and when, plus the original times if they changed, for example *"Edited by Bob Brown (BB) on 2026-12-07 9:14 AM; originally 2:10 PM–2:52 PM"*.
- The edit note appears in the case view, in My Time and in the ledger's **Edited** column.
- **History** shows every version of an entry.

> **Today's limits:** access is based on trust, not passwords. Someone joining could type an existing person's name and initials, and anyone who can open the shared folder can edit the office settings file in a text editor. Proposed fixes are in [Future development](#future-development).

---

## Shared and network drives

The app is built for shared folders that aren't always there.

- **Your time is saved on this computer first.** It's then written to the case folder in the background. If the folder can't be reached, the entry waits and is written as soon as it can be. Nothing waits on the drive, so the timer never freezes.
- **A drive that stops responding** (a network share whose server went away, for example) is given up on after about 15 seconds. The app shows a warning naming the folder. Its cases stay in the list and timers on them still work. When the drive answers again, the app catches up and the warning goes away.
- **A drive that's missing at startup** (not connected yet, say): its cases appear as **Folder not found** until it connects. The app checks again every 5 minutes. Cases you have time recorded for stay available.
- **Ledger open in Excel:** if someone has a case's `Time Ledger.xlsx` open, the app retries every 30 seconds until it can save.
- **Sync-tool conflicted copies** of the ledger (Dropbox's "conflicted copy", OneDrive's "-COMPUTERNAME" copies) are moved to the trash, because the ledger is regenerated anyway.
- **Moved or renamed case folders** are recognized, and your time follows the folder.

---

## Where the data lives

**In each case folder (shared).** Both are created only once time exists for the case.
- **`Time Ledger.xlsx`:** the generated spreadsheet. Don't edit it by hand; it is rebuilt from the records.
- **`.timeledger/`** (hidden): one change-log file per person per computer (`log-<INITIALS>-<id>.json`). Each is append-only: every create, edit and delete is a new record, so nothing is ever overwritten.

**At the root of a case location (shared).**
- **`.timeledger-office.json`:** the office settings (people, reviewers, billing rule).

**On each computer only.** These are the app's local settings, the running timer, and a backup of every record that person made:
- Mac: `~/Library/Application Support/Case Time Tracker`
- Windows: `%APPDATA%\Case Time Tracker`

Because each person's records are written to their own file, two people saving at the same moment never overwrite each other. If a case folder's records are lost (deleted, or rolled back by a sync tool), the app restores that person's records from their computer's backup.

---

## Settings

| Section | What you can change |
|---|---|
| **Profile** | Name and initials (only until time is recorded on this computer) |
| **Case Locations** | Add or remove case folders; include or exclude sub-folders |
| **Office** | Billing rule; who is a reviewer; which office settings file to use; **Rebuild all ledgers now** (reviewers) |
| **Timers** | Long-running check (default 180 minutes), idle limit (default 15 minutes), launch at login |

---

## Troubleshooting

| Problem | What to do |
|---|---|
| Mac says the app "is damaged" | Run `xattr -cr "/Applications/Case Time Tracker.app"` in Terminal (see [Install](#mac)) |
| Windows says "Windows protected your PC" | Click **More info → Run anyway** |
| A case shows **Folder not found** | Its drive isn't connected or the folder was moved. Connect the drive; the app checks again within 5 minutes (or restart the app) |
| Warning: "The case folder … is not responding" | The drive stopped answering. Keep working; time is saved on this computer and written there when the drive answers |
| The ledger didn't update | Someone may have it open in Excel; it updates within 30 seconds of being closed. A reviewer can also use **Rebuild all ledgers now** in Settings → Office |
| "Your time was saved, but the timer could not be updated" | The entry is safe. The app couldn't write its timer file on this computer (disk full or locked), so check free disk space. After a restart the app won't count that time again |
| Someone can't edit an entry | Only the person who recorded it or a reviewer can change it |

---

## Future development

These are written up but not built. They're options for the office to decide on.

### Access levels (administrator, editor, staff)

Proposed in [docs/future-upgrades/roles-and-permissions.md](docs/future-upgrades/roles-and-permissions.md):

- **Administrator:** adds people, sets their level and the billing rule, and edits anyone's time below administrator.
- **Editor** (for example an attorney): edits time only for the staff assigned to them, or all staff if allowed.
- **Staff** (for example a paralegal): records and edits only their own time.
- Nobody edits time for someone at their own level or above. Only an administrator adds people, using one-time codes.

There are two ways to build it:
- **Option A: the app enforces the rules.** Moderate effort. It stops people posing as someone else, but someone who edits the hidden files in a text editor can still change levels.
- **Option B: digital signatures.** Each person's computer signs their records, and the administrator signs the list of people. Roughly twice the effort of option A, but hand edits are detected and ignored. This is the recommended option if the records matter for billing.

### Before handing out the Windows version

- Run the full Windows checklist in [docs/WINDOWS-TESTING.md](docs/WINDOWS-TESTING.md).

### Smaller items

A running list of minor fixes and polish noted during development is in [docs/superpowers/followups-2026-12-06.md](docs/superpowers/followups-2026-12-06.md). The main ones:

- Ledger **Billed (hrs)** cells are text, so Excel can't sum them; numeric cells would be better.
- **My Time** "Today" doesn't move forward past midnight while the window stays open.
- The app keeps no log file. A log in the app's data folder would make remote troubleshooting easier.
- There is no **Refresh** button: new or reconnected case folders show up at the next automatic check (every 5 minutes) or when the app restarts.
- **Code signing:** signing with an Apple Developer ID (and notarizing) and a Windows code-signing certificate would remove the "unidentified developer" warnings. Both need paid certificates.

### Design documents

- [docs/build-conversation.md](docs/build-conversation.md): the conversation that built the app.
- [docs/design/2026-12-06-time-tracker-design.md](docs/design/2026-12-06-time-tracker-design.md): the original design.
- [docs/superpowers/plans/2026-12-06-case-time-tracker.md](docs/superpowers/plans/2026-12-06-case-time-tracker.md): the implementation plan.

---

## Building from source

Requires [Node.js](https://nodejs.org) 20.19+ or 22.12+.

```bash
npm install
```

```bash
npm test             # unit and end-to-end tests (about 375)
npm run typecheck    # TypeScript check
npm run dev          # run the app in development
npm run dist:mac     # .dmg for Apple silicon and Intel (ad-hoc signed), written to dist/
npm run dist:win     # Windows installer (x64), written to dist/
```

**Notes:**
- `npm run dist:win` also works on a Mac (no Wine needed), because the installer is unsigned.
- Installers go to `dist/`, which isn't committed.
- To check a Mac build's signature:

  ```bash
  codesign --verify --deep --strict --verbose=2 "dist/mac-arm64/Case Time Tracker.app"
  ```

- Some tests stand in for a hung network drive with a named pipe. Those tests run on macOS and Linux and are skipped on Windows.

**Stack:** Electron, React, TypeScript, electron-vite, ExcelJS, Vitest, electron-builder.

---

## Project layout

```
src/
  core/        Time records, ledger, billing, office settings, backup, folder scanning (no Electron)
  main/        Electron main process: app controller, tray/menu bar, windows, idle and sleep monitors
  renderer/    The window (React): case list, case view, My Time, Settings, prompts
  shared/      Types shared by the main process and the window
tests/         Unit, controller and end-to-end tests
build/         App and tray icons
docs/          Design, plan, Windows testing guide, future upgrades
```

---

## License

[MIT](LICENSE). Anyone may use, copy, change and share this software, including commercially, as long as the copyright notice and license are kept with it. It comes with no warranty.
