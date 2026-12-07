# Case Time Tracker — Design

Date: 2026-12-06
Status: Ready for approval

## 1. What this is and why

An attorney wants a simple time tracker built around the office's case folders. You point the app at the folders where client files live. It treats each client folder as a case, and you click a case to start and stop a timer. Every stretch of time is recorded and kept in a ledger that the app updates automatically inside that case's folder. That puts the time record next to the rest of the case file, where anyone with access to the folder can see it, with no separate system or cloud service.

It must run on Mac and Windows, and more than one person (e.g. the attorney and a paralegal) may log time to the same case.

**Success looks like:** starting and stopping time takes one or two clicks. Every case folder holds an up-to-date, readable `Time Ledger.xlsx`. No time is ever lost, whether to a crash, a forgotten timer, a locked file, an offline network drive, or two people working on the same case.

## 2. Goals, non-goals, anti-goals

**Goals**
- Discover cases from one or more folder locations (local, Dropbox, OneDrive, network share), with per-folder include/exclude.
- One-click start/stop timer per case, reachable from the menu bar (Mac) / system tray (Windows).
- Quick, skippable description prompt when a timer stops.
- Configurable billing increments.
- Catch forgotten timers and let the user set the real end time.
- Write a formatted Excel ledger into each case folder, kept current automatically.
- Support multiple timekeepers writing to the same case folders without conflicts.

**Non-goals (v1)**
- Invoicing, hourly rates, or dollar amounts.
- Any integration (Filevine, practice-management software, accounting). The user said no.
- Any server, cloud service, login, or account system.
- Mobile apps.
- Auto-update and code signing. Installers are unsigned at first, and users click through the OS warning once.

**Anti-goals (failure even if it "works")**
- Losing or silently changing a time entry.
- One person's app overwriting another person's time.
- Producing Dropbox/OneDrive "conflicted copy" files of time data.
- Cluttering client folders. The app adds exactly one visible file (`Time Ledger.xlsx`) and one hidden folder (`.timeledger/`) per case, and only once time has been recorded for that case.
- Sending any data off the machine and shared folders.

## 3. Constraints

- Platforms: macOS and Windows (Linux is fine if it comes for free).
- Case folders may sit on local disk, a sync service (Dropbox, OneDrive), or an SMB network share. File-change notifications are unreliable on network shares, so discovery must work by polling.
- Synced folders: avoid two machines writing the same file.
- Excel on Windows locks open `.xlsx` files, so writes must tolerate a locked ledger.
- Network drives may be offline, so the app must keep working and catch up later.

## 4. Approaches considered

1. **Electron desktop app (chosen).** Installed on each Mac/PC. Has a menu-bar/tray timer and direct file access, and it writes real `.xlsx` files (ExcelJS). Trade-offs: large installer (~100 MB), and code signing costs money ($99/yr Apple, ~$100–300/yr Windows), which is deferred.
2. **Python + Qt desktop app.** Cross-platform, but installer packaging is clumsier, the UI is plainer, and the tray behaviour is harder to get right. No advantage here.
3. **Web app on a server.** Ruled out. It can't reach local folders or shares without per-machine software, and it would host client data elsewhere, which the user doesn't want.

The user picked option 1.

## 5. How it works

### 5.1 Case locations and discovery (decided by user)

- Settings has a **Case Locations** list. **+ Add location** opens a folder picker. Any number of locations can be added and each can be removed.
- Each **immediate subfolder** of a location is a case, named after the folder.
- Each location lists its subfolders with a checkbox. Unchecking a folder (e.g. `_Admin`, `Templates`) hides it from the case list, and the choice is remembered.
- *My call:* new subfolders that appear later are **included automatically** (checked).
- *My call:* locations are rescanned on app start, every 5 minutes, and on a manual **Refresh**. Polling, not file watchers, because of network shares.
- *My call:* location and include/exclude settings are **per install** (each person configures their own app).

```
Settings › Case Locations
┌──────────────────────────────────────────────┐
│ ~/Dropbox/Clients                 [Remove]   │
│   ☑ Adams, J.      ☑ Baker Estate            │
│   ☐ _Admin         ☐ Templates    ...        │
│ //OfficeServer/Litigation         [Remove]   │
│   ☑ Smith v. Jones ...                       │
│ [ + Add location ]                           │
└──────────────────────────────────────────────┘
```

### 5.2 Case identity, renames, and moves (my call)

- A case *is* its folder. All of a case's time data lives inside the folder in `.timeledger/`, so a rename or move keeps the history attached automatically. No case-ID file and no prompt are needed, and no shared file is created that two people could both write to.
- Every entry has a unique ID. The local backup (5.6) finds a renamed folder again by matching its own log file inside it.
- Before any time is recorded, nothing is written into the folder.
- If a folder with existing history disappears (deleted, moved outside all locations, or drive offline), its time stays in the local backup (5.6) and the case shows as "unavailable" rather than vanishing.

### 5.3 Timer (decided by user, details are my calls)

- Main window: searchable case list. Recently used cases are at the top, and each row shows today's time for that case. Click a case to start, and click the running case to stop.
- The menu bar / tray icon shows the running case and elapsed time. Its menu offers Stop, recent cases (to start or switch), and Open window.
- **One running timer per person.** Starting another case stops the current one, which triggers its description prompt.
- The running timer's state (case, start time) is saved to disk immediately, so a crash, reboot, or quit doesn't lose it. On relaunch the timer is still running (subject to the forgotten-timer check).

```
┌ Case Time Tracker ───────────────────────────┐
│ 🔍 Search cases                              │
│ ● Smith v. Jones          1:12:40  [Stop]    │
│   Adams, J.               today 0.6          │
│   Baker Estate            today 0.0          │
│   ...                                        │
│ [+ Manual entry]                 [Settings]  │
└──────────────────────────────────────────────┘
```

### 5.4 Description prompt (decided by user)

- When a timer stops, a small window asks "What did you work on?" with the case name, duration, and a single text field.
- Enter saves, and **Skip** saves the entry with a blank description. The description can be edited later.
- *My call:* the prompt doesn't block a new timer from starting. If you switched cases, the new timer is already running while you type.

### 5.5 Forgotten timers and corrections (decided by user, thresholds are my calls)

- **Long-running check:** if a timer has run longer than a configurable limit (default 3 hours), a notification asks "Still working on *Case*?" with **Yes** / **Stop and set end time**.
- **Idle check:** if the computer has been idle for longer than a configurable limit (default 15 minutes), on return the app asks: "You were away 42 min. Keep it / Discard idle time / Stop at when you left."
- **Overnight / relaunch:** if the app starts or the computer wakes and a timer has been running past the long-running limit, the app asks for the real end time before doing anything else.
- **Manual override:** you can edit the start time, end time, and description of your own entries, and delete them (with confirmation). **Reviewers** can do the same to anyone's entries (§5.9). Every change updates the case's ledger and is kept in the entry's history.
- *My call:* **Manual entry** lets you add time after the fact (date, start/end or duration, description), e.g. for a call taken away from the computer.

### 5.6 Storage and multiple timekeepers (my call, follows the agreed approach)

- Each install has a settings profile: **name**, **initials**, and an auto-generated **install ID**.
- In each case folder, each install writes only its own file: `.timeledger/log-<initials>-<installID>.json`. Using one file per install (not per person) means even one person on two computers never has two writers on the same file.
- *My call (from review):* the file is an **append-only change log**, not a list of current entries. "Entry created," "entry changed (new values)," and "entry deleted" are each recorded with who, when, and the entry ID. The current state of an entry is its latest record across **all** log files in the folder. This means:
  - an edit to an entry can be recorded in the editor's own file, so a reviewer's correction to someone else's entry never writes to that person's file;
  - **audit trail for free:** every prior version and every deletion is kept. The app shows an entry's history, and the ledger shows only current values;
  - a person on a new computer or a reinstall can still edit their earlier entries, because edit rights follow the person (name/initials), not the install.
- Writes are atomic (write a temporary file, then rename) to avoid half-written files.
- Each install also keeps a **local backup** of all its own entries in the app's data folder. If a case folder can't be written (offline drive, permissions), the entry is saved locally, marked "pending," and written to the folder when it becomes available. A small warning badge shows pending items.
- Times are stored as ISO timestamps with time zone offset, plus actual duration in seconds. Billed hours are computed when the ledger is written, so changing the increment setting never alters stored data.

### 5.7 The ledger: `Time Ledger.xlsx` (format agreed, details are my calls)

- Rebuilt from **all** `log-*.json` files in the case's `.timeledger/` folder.
- *My call (from review), to keep two machines from rewriting it at once:* an install rebuilds the ledger right after **it** changes something in that case (debounced by a few seconds). On rescan it rebuilds only if a log file is more than 10 minutes newer than the ledger, which repairs a missed update without racing whoever made the change.
- If Dropbox/OneDrive still creates a conflicted copy of the ledger (only possible when two people change the same case within seconds), the app rebuilds the real ledger and removes the conflicted copy. It removes **only** copies of its own generated `Time Ledger` file, which hold no data that isn't in the logs. It never touches log files or anything else in the folder. Conflicted copies of a log file can't occur because each log has a single writer.
- Columns: **Date · Timekeeper · Start · End · Actual (h:mm) · Billed (hrs) · Description**, sorted by date and start time.
- Header block: case name, "Generated <date/time>", total billed hours, and a subtotal for each timekeeper.
- Formatted for reading and printing: bold header, frozen header row, column widths set, landscape print setup.
- **The spreadsheet is a generated report, not the source of truth.** Edits made directly in Excel will be overwritten at the next update, and a note in the header says to make changes in the app. (This differs from my earlier remark that you could edit it by hand. Hand edits would be lost or would conflict across users.)
- If the file is locked (open in Excel), the app retries every 30 seconds and shows "Ledger waiting: *Case* (open in Excel)" until it succeeds. No entry data is at risk, since the log files are separate.

### 5.8 Billing increments (decided by user, defaults are my calls)

- Setting: increment of **0.1 hr (6 min)** (default), **0.25 hr (15 min)**, **1 min**, or custom minutes.
- Rounding: **round up** (default) or **round to nearest**.
- Optional minimum per entry (default off).
- Rounding is applied **per entry**, and the ledger shows both actual time and billed hours.
- **One office-wide setting (decided by user)**, stored in the office settings file (§5.9). Every machine rounds every entry the same way, whoever rebuilds the ledger.
- *My call:* only reviewers can change it. A change applies to every ledger the next time each is rebuilt, and the app offers to rebuild all ledgers right away. Stored entries are never altered, only the billed column is recalculated.

### 5.9 Office settings and reviewers (decided by user, details are my calls)

- Office-wide settings live in a single **office settings file**, `.timeledger-office.json`. *My call:* the first person to set up the app creates it at the root of their first case location. When someone else adds that location, their app finds the file and joins it. Settings show the file's path and allow pointing to a different one.
- It holds: the **billing increment and rounding** (§5.8) and the **reviewer list** (by timekeeper name/initials).
- **Reviewers** (e.g. the attorney) can edit or delete **anyone's** entries and change office settings. Everyone else edits only their own entries. Every reviewer change records who made it and when, and the entry's history shows the original next to the correction.
- The first person to set up the office file is automatically a reviewer.
- **Limit, stated plainly:** with no logins or server, this is an honor-system control enforced by the app, not security. Anyone with access to the shared folders could alter files outside the app. The append-only history makes changes made inside the app visible. The same is true of any file-based system.

### 5.10 My Time view (decided by user, details are my calls)

- A **My Time** screen lists your entries across **all** cases for **Today**, **This week**, or a custom date range, grouped by day. Each row shows case, description, actual time, and billed hours, with day and period totals.
- Rows can be edited from here, same as anywhere else.
- **Export to Excel** saves the current view as a formatted `.xlsx` wherever you choose.
- *My call:* reviewers can switch the view to any timekeeper, or to "everyone," so they can review time before billing.
- Data comes from the logs in the case folders, so reviewer corrections show up. When a folder is unreachable, the app falls back to the local backup and marks those rows "may be out of date".

## 6. Technology (builder's calls, stated)

- Electron + TypeScript. The UI framework is up to the builder (React suggested).
- ExcelJS for `.xlsx` generation.
- Local settings and backup stored as JSON in the OS app-data folder.
- Electron `Tray`, `Notification`, and `powerMonitor` (idle time, sleep/wake).
- electron-builder for an unsigned `.dmg` (Mac) and NSIS `.exe` installer (Windows).
- Automated tests for: rounding, ledger generation from multiple log files (including cross-file edits and deletes), the atomic write/pending queue, discovery with include/exclude, timer state recovery, reviewer vs. non-reviewer edit permissions, and My Time aggregation/export.

## 7. Left to the builder

- UI layout details and styling beyond the sketches.
- Exact JSON schemas.
- Launch at login (suggested: on, as a setting).
- Keyboard shortcut to start/stop (nice to have).

## 8. Decisions from the review round

1. **Editing:** each person edits their own entries. Designated reviewers can correct or delete anyone's, with full history (§5.9).
2. **My Time:** yes. Cross-case day/week/range view with Excel export (§5.10).
3. **Billing increments:** one office-wide setting (§5.8, §5.9).
