# Windows: install and test

Case Time Tracker has been built and tested on macOS. The Windows installer builds cleanly, but **it has never been run on a Windows PC.** This guide is for whoever does that first run. It takes about an hour, and no programming is needed.

Work through the checks in order. For each one, mark **Pass** or **Fail** in the report form at the end. If something fails, take a screenshot and write down exactly what you did and what you saw.

---

## What you need

- **A Windows 10 or 11 PC (64-bit)** you can install software on. Administrator rights aren't needed.
- **A test folder of fake cases.** Don't use real client folders for testing. Make a folder such as `C:\TimeTest\Clients` with three empty sub-folders: `Adams`, `Baker` and `Carter`.
- **Excel**, or another program that opens `.xlsx` files.
- **For the network checks (section 6), if available:**
  - A shared network folder: a mapped drive like `Z:\` or a path like `\\server\share`.
  - Or a Dropbox or OneDrive folder.
  - Make a `Clients` folder with a couple of fake case sub-folders there too.
- **Optional:** a second computer (Windows or Mac) to test two people sharing one folder (section 7).

---

## 1. Install

Download `Case.Time.Tracker.Setup.0.1.0.exe` from the project's [Releases](https://github.com/aaron-agent-corporation/case-time-tracker/releases) page.

| # | Do this | Expect this |
|---|---|---|
| 1.1 | Run the installer | Windows may show **"Windows protected your PC"**. This is expected, because the app isn't signed. Click **More info**, then **Run anyway** |
| 1.2 | Follow the installer, keeping the default folder | The default folder is `C:\Users\<you>\AppData\Local\Programs\Case Time Tracker`. The installer finishes without errors |
| 1.3 | Open the Start menu and type "Case Time Tracker" | The app is listed and opens a window |
| 1.4 | Look at the system tray (bottom right; click **^** if the icon is hidden) | The app's icon is there. Hovering over it shows "Case Time Tracker — no timer running" |
| 1.5 | Click the tray icon once | The app window opens or comes to the front |

Note your Windows version (Settings → System → About), the antivirus in use, and whether the screen scaling is above 100%.

---

## 2. First run

| # | Do this | Expect this |
|---|---|---|
| 2.1 | Enter a name, such as `Test User`, and initials, such as `TU` | Moves on to choosing a case folder |
| 2.2 | Add the case folder `C:\TimeTest\Clients` | The three cases Adams, Baker and Carter appear |
| 2.3 | Open **Settings → Office** | You're listed as a reviewer. Billing shows the default rule |
| 2.4 | In File Explorer, open `C:\TimeTest\Clients` | A file `.timeledger-office.json` is there |
| 2.5 | Add a sub-folder `_Admin` to `C:\TimeTest\Clients`. Wait 5 minutes or restart the app, then exclude it in **Settings → Case Locations** | `_Admin` appears and can be excluded; it then disappears from the case list |

---

## 3. Timer basics

| # | Do this | Expect this |
|---|---|---|
| 3.1 | Click **Adams** to start a timer | The timer runs. Hovering over the tray icon shows "Adams — 0:00" and the time counts up (the tray text updates every 30 seconds) |
| 3.2 | Right-click the tray icon | The menu shows Adams with elapsed time, **Stop**, **Recent cases**, **Open window** and **Quit** |
| 3.3 | After at least 2 minutes, click **Stop** in the window | A box asks for a description. Type `test one` and save |
| 3.4 | Click **Adams** in the list to open the case | One entry, with the right start time, length and description |
| 3.5 | Look in `C:\TimeTest\Clients\Adams` in File Explorer | `Time Ledger.xlsx` is there. With **View → Show → Hidden items** turned **off**, the `.timeledger` folder is **not** visible. Turning hidden items on shows it |
| 3.6 | Open `Time Ledger.xlsx` in Excel | The entry is listed with date, your initials, start, end, actual time, billed hours and description |
| 3.7 | Start **Adams**, wait 2 minutes, then click **Baker** | Adams stops and asks for a description; Baker starts |
| 3.8 | Stop Baker using **Stop** in the **tray menu** | Asks for a description; the entry is saved under Baker |
| 3.9 | Start a timer and stop it after 20 seconds | No entry is saved, because spans under one minute are discarded |
| 3.10 | In a case, click **Add manual entry**, enter 9:00–9:30 today, and save | The entry appears |
| 3.11 | **Edit** that entry: change the description, then save | The entry shows "Edited by Test User (TU) on …". **History** lists both versions |
| 3.12 | **Delete** the entry | It disappears from the case and from the ledger |

---

## 4. Windows-specific behaviour

| # | Do this | Expect this |
|---|---|---|
| 4.1 | Close the window with the **X** | The app keeps running in the tray, and the tray icon is still there |
| 4.2 | Start a timer, then choose **Quit** from the tray menu. Open the app again from the Start menu | The timer is still running, from the original start time |
| 4.3 | Keep `Adams\Time Ledger.xlsx` **open in Excel**. Record a 2-minute entry on Adams | The app doesn't show an error and doesn't freeze. Excel keeps the old version open |
| 4.4 | Close Excel. Wait 30–60 seconds, then reopen the ledger | The new entry is now in the ledger |
| 4.5 | In **Settings → Timers**, turn on **Launch at login**. Sign out of Windows and back in | The app starts on its own and the tray icon appears |
| 4.6 | Turn **Launch at login** off again. Sign out and back in | The app doesn't start on its own |
| 4.7 | Set a screen scaling of 125% or 150% (Settings → Display), if not already | The window and tray icon look sharp and nothing is cut off |
| 4.8 | Add a case folder whose path has spaces and an accent, for example `C:\TimeTest\Client Files\Müller` (as a sub-folder of a location) | The case is listed. Timing and its ledger work |

---

## 5. Forgotten-timer questions

For these checks, set **Settings → Timers → Idle limit** to `1` and **Long-running timer check** to `2`. Put both back to 15 and 180 afterwards.

| # | Do this | Expect this |
|---|---|---|
| 5.1 | Start a timer. Don't touch the mouse or keyboard for about 2 minutes, then move the mouse | A question asks what to do with the idle time: keep it, discard it, or stop when you went idle |
| 5.2 | Choose **discard** the idle part | The time before you went idle is saved as an entry, and the timer keeps running from now |
| 5.3 | Leave a timer running for 3 minutes while using the computer | A question asks whether you're still working. Answering "still working" keeps it running |
| 5.4 | Start a timer. Put the PC to sleep (Start → Power → Sleep) for at least 3 minutes, then wake it | A Windows notification says "When did you stop working on …?" and the window asks for the end time. The saved entry ends at the time you give |
| 5.5 | Answer or stop the timer from 5.4. Start a new timer, lock the screen (**Windows key + L**) for about 90 seconds, then unlock | A notification says "You were away … min" and the idle question from 5.1 appears |

---

## 6. Network and shared drives

These are the most important checks, because Windows handles network drives differently from a Mac. Skip any you have no shared folder for, and note that in the report.

| # | Do this | Expect this |
|---|---|---|
| 6.1 | Add the network `Clients` folder as a second case location, using a mapped drive letter such as `Z:\Clients` | Its cases appear with the local ones. Timing and ledgers work |
| 6.2 | If possible, also try the same folder by its network path (`\\server\share\Clients`) on a fresh install, or remove and re-add it | Works the same way |
| 6.3 | Start a timer on a **network** case. Turn **Wi-Fi off** or unplug the network cable. Wait 30 seconds, then click **Stop** | Stop works within a few seconds; the app never freezes. A warning names the network folder as not responding or unavailable. The entry shows in the case view |
| 6.4 | While still disconnected, start and stop a timer on a **local** case (`C:\TimeTest\Clients`) | Works normally and without delay |
| 6.5 | Reconnect the network. Wait up to 5 minutes | The warning goes away. In File Explorer, the network case's `.timeledger` folder and `Time Ledger.xlsx` now include the entry made while offline |
| 6.6 | Quit the app. Disconnect the network. Open the app | It opens normally. The network cases you have time on are still listed, and a warning says the folder isn't available |
| 6.7 | Reconnect and wait up to 5 minutes | Everything catches up; no warnings |
| 6.8 | **Dropbox/OneDrive only:** record entries on a synced case from this PC while the folder is also open on another computer | No errors. If the sync tool makes a "conflicted copy" of `Time Ledger.xlsx`, the app moves it to the Recycle Bin |

---

## 7. Two people, one office (optional)

This needs a second computer, Windows or Mac, with the same shared folder available.

| # | Do this | Expect this |
|---|---|---|
| 7.1 | On the second computer, install the app. Use a different name and initials (such as `Second Person`, `SP`), and add the **same** shared `Clients` folder | Joins the office as a timekeeper, not a reviewer |
| 7.2 | Both computers record time on the same case | Both people's entries appear in the case and in its ledger, each under the right name |
| 7.3 | On the reviewer's computer, open **My Time** and choose **Everyone** | Both people's time is shown, with whose it is |
| 7.4 | The timekeeper (SP) tries to edit the reviewer's entry | Not allowed: no Edit button |
| 7.5 | The reviewer edits SP's entry | Allowed. The entry shows "Edited by …" on both computers after a refresh, which happens every 5 minutes or after a restart |

---

## 8. My Time, export and uninstall

| # | Do this | Expect this |
|---|---|---|
| 8.1 | Open **My Time** and pick this week | Your entries are listed by day with totals |
| 8.2 | Click **Export** and save to the Desktop | An `.xlsx` file is saved and opens in Excel |
| 8.3 | Uninstall: Settings → Apps → Case Time Tracker → Uninstall | Uninstalls cleanly. The tray icon is gone. The case folders and their ledgers are untouched |
| 8.4 | Look in `%APPDATA%\Case Time Tracker` (paste it into File Explorer's address bar) | The local settings and backup are still there. This is expected; delete the folder to remove them |

---

## If something goes wrong

Please send:

1. **The check number** that failed, what you did, and what you saw. Screenshots help most.
2. **Your Windows version** and antivirus.
3. **The app's data folder**, zipped: `%APPDATA%\Case Time Tracker`. It holds settings, the timer file and a backup of the test entries. Since the entries are fake test data, it's safe to share.
4. **The case folder involved**, zipped, with its hidden `.timeledger` folder. Turn on hidden items first so it's included.

**If the app won't start at all or crashes:**
1. Open **Command Prompt**.
2. Run:

   ```bat
   "%LOCALAPPDATA%\Programs\Case Time Tracker\Case Time Tracker.exe" --enable-logging
   ```

3. Copy whatever text appears in the Command Prompt window.

---

## Report form

Copy this into an email or a GitHub issue and fill it in.

```
Windows version:            (e.g. Windows 11 23H2)
Antivirus:                  (e.g. Microsoft Defender)
Screen scaling:             (e.g. 150%)
Network folder type tested: (mapped drive / UNC path / Dropbox / OneDrive / none)
Second computer tested:     (yes, Windows / yes, Mac / no)

1. Install           1.1 __  1.2 __  1.3 __  1.4 __  1.5 __
2. First run         2.1 __  2.2 __  2.3 __  2.4 __  2.5 __
3. Timer basics      3.1 __  3.2 __  3.3 __  3.4 __  3.5 __  3.6 __
                     3.7 __  3.8 __  3.9 __  3.10 __ 3.11 __ 3.12 __
4. Windows-specific  4.1 __  4.2 __  4.3 __  4.4 __  4.5 __  4.6 __  4.7 __  4.8 __
5. Forgotten timer   5.1 __  5.2 __  5.3 __  5.4 __  5.5 __
6. Network drives    6.1 __  6.2 __  6.3 __  6.4 __  6.5 __  6.6 __  6.7 __  6.8 __
7. Two people        7.1 __  7.2 __  7.3 __  7.4 __  7.5 __
8. Export/uninstall  8.1 __  8.2 __  8.3 __  8.4 __

(Pass / Fail / Skipped for each. For every Fail: what you did, what you saw, screenshot.)
```

---

## For the developer: what's Windows-specific in the code

These are the places a Windows-only problem is most likely to show up, so the checks above aim at them.

- **Hidden `.timeledger` folder:** made hidden with `attrib +h`, because Windows doesn't hide dot-folders (`src/core/changeLog.ts`, `hideFolder`). Check 3.5.
- **Excel file locks:** Windows reports a ledger open in Excel as `EBUSY` or `EPERM`. The app treats both as "locked" and retries every 30 seconds (`src/core/ledger.ts`). Checks 4.3 and 4.4.
- **Antivirus and indexer locks:** saving a file retries a rename up to 5 times over about a second on `EPERM`, `EACCES` or `EBUSY` (`src/core/jsonFile.ts`). If saves fail on a PC with aggressive antivirus, this is where to look.
- **Paths:** case folder paths are compared without regard to letter case on Windows (`src/main/controller.ts`, `caseInsensitivePaths`; `src/core/folderGate.ts`). Checks 6.1 and 6.2.
- **Hung network drives:** reads and writes per location go one at a time, with a 15-second timeout. The app also raises Node's I/O thread pool to 16 (`src/core/folderGate.ts`, `src/main/threadpool.ts`). The automated tests for this use a named pipe and are **skipped on Windows**, so checks 6.3–6.7 are the only Windows test of it.
- **Tray:** a left click opens the window on Windows, and the tooltip carries the elapsed time, since Windows has no menu bar title (`src/main/tray.ts`). The icon is the app icon scaled to 16×16. Checks 1.4, 1.5, 3.1 and 3.2.
- **Launch at login:** uses Electron's `app.setLoginItemSettings`. Checks 4.5 and 4.6.
- **Installer:** NSIS, per-user, not one-click, with the install folder choosable (`electron-builder.yml`). It's unsigned, so SmartScreen warns. Checks 1.1, 1.2 and 8.3.
- **Sleep and lock:** handled through Electron's `powerMonitor` events `suspend`/`resume` and `lock-screen`/`unlock-screen` (`src/main/power.ts`). Checks 5.4 and 5.5.

**Running the automated tests on Windows (optional, for a developer):**
1. Install Node.js 22 or later.
2. Clone the repository.
3. Run:

   ```bat
   npm install
   npm test
   ```

The hung-drive tests are skipped there by design. Everything else should pass.
