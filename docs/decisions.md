# Decisions

These are the choices behind the app. Each entry gives its reasons and what it costs. CLAUDE.md sets the requirements; this file records how they were met.

## Stack: Electron + TypeScript strict + React + exceljs (as recommended)

We kept the recommended stack.

- **React** won over Svelte only because it is the stack the rest of the suite knows.
- **Vite** bundles the renderer through electron-vite.
- **Inter** comes in through `@fontsource-variable/inter` and is bundled as woff2, so the app loads no font from a CDN.
- **lucide-react** provides the icons as inline SVG.

Everything the renderer uses is bundled into `out/renderer`. Those packages are therefore devDependencies, and only the main-process libraries (`exceljs`) ship as `node_modules` inside the asar.

## Code layout

| Folder | What it holds |
|---|---|
| `src/shared/` | Pure domain code: money, dates, billing maths, the op reducer, selectors. It does no I/O, so all of it is unit-tested directly. |
| `src/main/store/` | Workbook mapping, atomic write, daily backup, journal, and the `Store` that ties them together. File access goes through a small `Fs` interface, so the tests can simulate Excel locks and crashes. |
| `src/main/` | Electron shell, IPC, the network lockdown, and print-to-PDF. |
| `src/preload/` | A typed `window.kinley` bridge (`KinleyApi`). The renderer has no Node access (`contextIsolation`, `sandbox`, no `nodeIntegration`). |
| `src/renderer/` | The React UI. |

## Every change is an op, applied by one reducer

The renderer never edits data directly. It sends an **op**, such as `stay.create`, `order.add`, `payment.add`, `checkout`, `bill.cancel` or `menu.update`, to the main process. There, `applyOp(data, op)` is a pure function that validates the op and returns new data, or throws a `DomainError` with a sentence the person can read.

This gives us three things:

- **One place for the rules.** "A bill is never edited", "an issued stay can't get more food" and "an advance must be positive" are each checked once.
- **Accurate previews.** The checkout screen builds its bill preview by running the same `checkout` op on a copy (`previewBill`), so the preview cannot disagree with the issued bill.
- **The journal stores ops, not files.** See the next section.

## Saving: journal first, then an atomic write

Each change is saved in five steps:

1. Apply the op in memory. If it is invalid, show the error and change nothing.
2. Append the op to `pending-changes.journal` and fsync it. From here on the change survives a crash or power cut.
3. Make the daily backup if it is the first save of the day.
4. Write the whole workbook to `kinley-data.xlsx.tmp`, then rename it over `kinley-data.xlsx`. A reader never sees a half-written file.
5. Clear the journal.

On start-up, the app loads the workbook and replays any journal that is left.

**Why the whole workbook is rewritten:** a year of a small homestay is a few thousand rows. Writing that takes well under a second, and a full write is the simplest thing that is certainly consistent. If the file ever gets slow, the fix is to split it into one workbook per year (`kinley-data-2027.xlsx`). The sheet format would not change.

## When Excel has the file open

There are two ways to detect this:

- **Before writing,** the app looks for the owner-lock files: `~$kinley-data.xlsx` for Excel and `.~lock.kinley-data.xlsx#` for LibreOffice.
- **While writing,** a rename that fails with `EBUSY`, `EPERM` or `EACCES` also counts as locked. Windows refuses to replace a file that Excel holds open.

When either happens:

- The save status becomes `locked`.
- The banner says **"Close the file in Excel, then retry."**
- The pending ops stay both in memory and in the journal, and the person can keep working.
- **Retry** tries again.
- **"Excel is closed, save anyway"** ignores a leftover lock file. Excel leaves one behind after a crash.

**If the owner saved edits in Excel meanwhile:** the file's modified time has changed. Before writing, the app reloads the workbook and replays the pending ops on top of it. An op that no longer fits is dropped instead of being forced in, for example food for a stay the owner deleted in Excel. Each dropped op is listed by name in the banner, so the person can enter it again. The owner's edits always win, because they are what the owner sees in Excel.

Tests cover each of these paths: lock file, `EBUSY` on rename, retry, force, the outside-edit merge with dropped ops, and crash recovery from the journal.

## Daily backups

- Before the first save of each calendar day, the app copies the current workbook to `backups/kinley-data-YYYY-MM-DD.xlsx`, through a `.tmp` file and a rename.
- Backups 60 or more days old are deleted.
- Files that don't match the naming pattern are never touched, so an owner's own copies in that folder are safe.
- **Settings → Save a backup copy…** writes a copy anywhere, for example to a USB drive.

## Money, rounding and nights

- **All money is in integer paise** (`Paise = number`, always an integer). The UI parses rupee input such as "1,250.50" into paise once, at the edge.
- **Line amount** = qty × rate, which is exact.
- **Percent discount** = subtotal × bp / 10000, rounded half-up to the paise. Basis points let 2.5% stay an integer. An amount discount is capped at the subtotal.
- **Tax** (`taxEnabled`, off by default, no GST for now) applies after the discount in the same basis-point form. To switch it on later, the owner sets a label and rate in Settings. The bill already has a tax line that appears only when the tax is non-zero.
- **Round-off to the nearest rupee** is a setting, on by default. It rounds the final total half away from zero, and the round-off appears as its own line on the bill.
- **Balance** = total − advances − paid now. If it is negative, the bill says "Refund due". The checkout screen blocks taking more than the balance, so this only happens when advances exceed the bill.
- **Nights** = calendar nights between the check-in and check-out *dates*, with a minimum of 1. Staff can override it at checkout. 0 is allowed for a day-use room.
- **Room rate.** The rate is copied onto the stay at check-in, so changing a room's price in Settings never alters a running stay. The same applies to food lines, which keep the rate they were added at.

## Bills are never edited

An issued `Bill` row is final: its numbers, lines and totals are copied onto it, not recalculated.

**To correct a room bill:**

1. **Cancel bill** (a reason is required) marks it `cancelled` and puts the stay into `correcting`.
2. Staff fix the stay: add or void food, take a payment.
3. Staff issue a new bill. It records `replacesBillNo`, and the old bill gets `replacedByBillNo`.

**To correct a walk-in bill:** cancelling it voids its payment, so day collections stay correct. "Issue corrected bill" then opens a new walk-in pre-filled from the cancelled bill.

Other rules:

- Bill numbers are sequential (`KH-0001`, …) and are never reused, including after a cancellation.
- Cancelled bills stay in the workbook and in search, with a CANCELLED watermark when viewed.
- A reprint always shows **DUPLICATE**.
- The bill lists each advance with its date and mode, but only when the payments still add up exactly to the stored "Advance paid" figure. Otherwise it falls back to that single stored line, so a later edit in Excel can never make a reprint disagree with the original.

## Workbook format

- Each sheet has human-readable headers, such as "Guest Name" or "Rate per night (₹)".
- Money is shown as rupees with 2 decimals (`#,##0.00`). Dates are `YYYY-MM-DD` text, so Excel can't reinterpret them by locale.
- The header row is frozen.
- A bill's frozen lines and discount rule are stored as JSON in one column of the Bills sheet. The bill's totals still have their own readable columns.
- On reading, columns are found **by header name, not position**. If the owner reorders columns or adds their own, nothing breaks.
- A missing required sheet or a corrupt file stops loading with a plain message, and the file is not overwritten.

## Offline, and nothing leaves the machine (except the optional online copy)

- `session.webRequest` blocks every request that is not `file:`, `data:` or `devtools:`. In dev it also allows the Vite dev server.
- New windows are denied, and so are all permission requests.
- A Content-Security-Policy is injected at build time: `default-src 'self'`, no remote scripts, fonts or connections.
- There is no telemetry, no crash reporter and no auto-updater. `electron-builder` has `publish: null`, so no update metadata is generated.

## Billing on the website as well (added 2026-12-05, at the owner's request)

CLAUDE.md asks for a fully offline app with no database. The owner first asked to see bills online (a one-way mirror), then to bill on the website as well, with both the PC and the website in use. The PC app is unchanged in how it works offline; sharing is opt-in.

- **One shared log of ops.** The app already made every change an op applied by one pure reducer, so the PC and the website share ops rather than tables. `public.ops` holds them; `append_op()` gives each a number under an advisory lock, so numbers commit in order and a reader that has seen op N has seen every op before it. Every client builds the data the same way: the first op is a `snapshot` of the PC's data, then each op in number order. An op that no longer fits when its turn comes is skipped by everyone alike (`fold` in `src/shared/oplog.ts`), so all sides end up identical.
- **Why not shared tables with row sync?** Rows would need per-field merge rules for stays, payments and bills, and the billing rules would have to be written again in SQL. With ops, the rules stay in one place (the reducer), and the same tests cover both sides.
- **The PC stays offline-first.** A change is applied, queued in an outbox (`cloud-share.json`, written before the journal so a crash cannot lose it), saved to Excel, and sent when online. Every 30 s it sends the outbox and reads new ops. When ops from the website arrive, or one of its own was skipped, it rebuilds: shared data + its still-unsent ops, written to Excel (`Store.adopt`). Unsent ops that no longer fit are dropped and listed in the banner.
- **The website is online-only.** It checks a change locally, sends it, reads the log back and shows the result only once the op has its place, so what it shows is what the PC will get.
- **Bill numbers are fixed in the op.** A printed number must never change. The PC writes `KH-n` into its checkout and walk-in ops when they are made; the website uses its own series `KHW-n` (`webBillPrefix`). Two browsers racing for the same `KHW` number: the second op is skipped as "already used" and the website retries with the next number before showing anything. The PC series counts only PC bills, so `KH-0007` follows `KH-0006` even if website bills came in between.
- **Conflicts.** Last-writer-loses by server order: if both sides check a guest into room 101, the second check-in is skipped and that side is told. Tested in unit tests and end to end.
- **Privacy.** ID-proof numbers are blanked in every shared op (`shareable`), and a `check` constraint on `ops` refuses any non-empty `idProof` anywhere in the JSON. The PC puts its own ID numbers back after each rebuild (`keepPrivate`). Phone numbers are shared because the bill prints them and the website bills too.
- **Excel edits while shared.** The log is the truth, not the file. Edits the owner makes in Excel to settings, rooms and menu are turned into ops (`excelEditsToOps`) and shared; edits to guests, orders, payments or bills are not used, and the banner says so.
- **Roles (RLS).** `app_users`: `sync` (the PC) and `staff` may append ops; `viewer` may only read; anyone not listed sees nothing. There are no insert, update or delete grants on `ops`; `append_op` is the only way in. Checked against real Postgres (PGlite): order, idempotency, privacy refusal, roles.
- **Website.** `web/` runs the same React screens as the PC (`src/renderer/src/root.tsx`) behind a sign-in, with `window.kinley` implemented over Supabase (`web/src/api.ts`). Website-only differences: no ID field, no Excel/data panel, no DUPLICATE mark (owner's request), **Download PDF** instead of a save dialog.
- **Credentials.** The PC signs in with the `sync` account; the password is sealed with Electron `safeStorage` (Windows DPAPI). The renderer stays locked down; only the main process talks to Supabase.
- **Keeping the free project awake.** Supabase pauses free projects after a quiet week. While on, the PC reads the log every 30 s; a daily Vercel Cron job (`api/keepalive.ts`) calls `public.keepalive()` so the project stays active while the PC is off. This lowers the risk; only the Pro plan removes it.
- **Bill PDFs on any device.** **Download PDF** clones the bill into an off-screen 210 mm frame (phones reflow the on-screen sheet), renders it with `html2canvas-pro` (understands the modern CSS colour syntax the styles use) and writes A4 pages with `jsPDF`. Both load only on click.
- **The earlier one-way `bills` table** is no longer written. It is left in place (nothing is deleted); a PC set up for the one-way copy asks to connect again.

## Printing

- The bill is a React component (`BillSheet`), and the same component is used for the checkout preview, the issued bill, reprints and the sample PDF.
- `@page { size: A4; margin: 0 }`, with the margins built into the sheet, so the output is identical whether or not Chrome's headers and footers are on.
- **Print** opens the Windows dialog with `webContents.print()`. **Save PDF** uses `printToPDF` and a save dialog.
- `npm run sample-bill` starts the real app in a temp data folder, puts in a fixed sample stay, and writes `docs/sample-bill.pdf`.

## Design

There is a light, warm theme on purpose, which departs from the suite's dark-first tokens. The reasons are daylight at a front desk, and bills that print on white paper. The details are in [DESIGN.md](DESIGN.md).

Key choices:

- 17px base text.
- Click targets of at least 44px.
- One primary action per screen.
- Plain words: "Add food", "Check out", "Take advance".
- The tile board shows every room at once.
- Adding food takes 2 clicks to open, with steppers and a single "Add" button.
- The layout works down to 390px.

## Packaging

electron-builder produces these files in `release/`:

| Target | File |
|---|---|
| `nsis` | `Kinley-Billing-Setup-<v>.exe`: assisted installer, per-user, with an option to change the folder, a desktop shortcut and a Start-menu shortcut. Uninstalling never deletes the data folder. |
| `portable` | `Kinley-Billing-Portable-<v>.exe` |
| `zip` | `Kinley-Billing-<v>-win-x64.zip` |

The installer is not code-signed, because no certificate is available. Windows SmartScreen asks once, and the README explains what to click.

### Cross-building for Windows from macOS

`npm run dist:win` was run on macOS (Apple Silicon) with **no Wine installed**, and it produced all three artefacts.

- electron-builder 26 writes the exe icon and version info itself, so it does not need `rcedit` under Wine.
- It downloads its own `makensis` and 7-Zip for macOS.

We checked that the built `.exe` contains the app icon and the product name.

Things that still need Wine or a Windows machine:

- Code signing, through `signtool`.
- **Running** the Windows build.

A smoke test on the hotel laptop (install, first-run setup, check-in, print to PDF, Excel lock) is the remaining manual step before handover.

If a future electron-builder version needs Wine for NSIS, build the zip (`electron-builder --win zip --x64`), which never needs it, or build on a Windows machine.

## Dependency audit

`npm audit --omit=dev` showed 2 moderate findings in `uuid < 11.1.1`, which `exceljs` pulls in. The advisory concerns `v3/v5/v6` with a caller-supplied buffer, and exceljs only calls `v4()`. We still pinned `overrides.uuid = ^11.1.1`, which keeps the same CommonJS `v4` export. The workbook round-trip tests pass with it, and the audit now reports 0 vulnerabilities.
