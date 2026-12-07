# Future upgrade: access levels (administrator, editor, staff)

Status: **not built.** Proposed 2026-12-07. The current reviewer setup stays for now. This is written down so whoever runs the office can decide later whether they want it.

## How it works today

- **First person is a reviewer.** Whoever first points the app at a folder with no office settings file creates `.timeledger-office.json` there and becomes a reviewer.
- **Later people are timekeepers.** Everyone who joins afterwards enters their name and initials and is added as a plain timekeeper.
- **Reviewers can promote others.** In Settings → Office → Timekeepers and reviewers, a reviewer can tick the box that makes any person a reviewer. The app refuses to remove the last reviewer.
- **What a reviewer can do:** edit or delete anyone's time, change billing, rebuild ledgers, and see everyone's time in My Time.
- **What a timekeeper can do:** edit or delete only their own time.
- **Edits are visible.** Every change after an entry is created shows who made it and when, in the app and in the ledger's Edited column, and History lists every version.

### Known weaknesses of today's setup

1. **Anyone can pose as an existing person.** Someone joining can type an existing person's name and initials, and the app accepts them as that person, with that person's reviewer rights (`joinOffice` in `src/core/office.ts`).
2. **The settings file can be edited by hand.** The reviewer list is plain text in the shared folder. Anyone who can open the shared folder can open the file in a text editor and add their own initials as a reviewer.

## What was asked for

Three levels:

- **Administrator.** Does everything: creates people, sets their level, sets billing, and edits time for anyone below administrator.
- **Editor**, for example an attorney. Edits time only for the staff assigned to them. The administrator can instead tick "may edit all staff" for an editor.
- **Staff**, for example a paralegal. Records and edits only their own time.

Rules:

- **Edit downward only.** Nobody may edit time for someone at their own level or above. Everyone may always edit their own time.
- **Only an administrator adds people.** Nobody can join the office on their own.
- **Getting set up.** The administrator creates a person in the app. That person installs the app, points it at the shared Cases folder and claims their account.
- **Sharing the folder.** The app does not share the Dropbox, OneDrive or network folder itself; the owner asked that it connect to nothing. The folder is shared the usual way, outside the app.

Proposed details, not yet confirmed:

- **One-time codes for claiming accounts.** The administrator gets a short one-time code per new person and hands it over. The new person enters it when setting up.
- **Who sees whose time.** In My Time, a person sees their own time plus the time of anyone they may edit. Administrators see everyone.
- **Moving from today's setup.** Today's reviewers become administrators.

## Option A: the app enforces the rules

- **How it works:** the app refuses anything a person isn't allowed to do, and one-time codes stop people posing as someone else.
- **Fixes:** weakness 1.
- **Does not fix:** weakness 2. Someone who edits the hidden files in a text editor can still change levels or time records, because the files are plain text in a shared folder and there is no server to check them.
- **Cost:** moderate. It changes the office file format (people with levels and assignments), the permissions check (`src/core/permissions.ts`), the join flow, the Settings screen and My Time.

## Option B: lock it with digital signatures

- **How it works:**
  - Each person's installed copy gets its own private signing key when they claim their account.
  - The administrator's key signs the list of people, their levels and who may edit whom.
  - Every time record is signed by the person who made it.
  - The app checks each signature against that person's level. It ignores any change made by hand or by someone not allowed to make it, and warns about it.
- **Fixes:** both weaknesses.
- **Cost:** about twice option A. The administrator also needs a printed recovery code, so the office isn't locked out if the administrator's computer dies.
- **Remaining gap:** someone with folder access can still delete files. The app's local backups keep each person's own records, and a missing or damaged log is already flagged.

## Recommendation at the time

Option B, if the access levels matter for billing records. Under option A, anyone with folder access can rewrite the levels in a text editor.
