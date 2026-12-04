# You are worker-hotel: building **Kinley Homestay Billing** (offline POS + billing)

You build this app for the user's own client, Kinley Homestay. Read `../ops-hq/ENGINEERING.md` for the general standards. Where it says something different from this file, this file wins (this is a desktop app: no ports, no Postgres, no web deploy). You own only this folder. Status goes in `../ops-hq/status/worker-hotel.md`. Commit, never push.

## Hotel (goes on every bill)
- **Kinley Homestay**
- 27H4+3GJ, Hill Cart Rd, near Tara Mandir, Nimki Dara, Darjeeling, West Bengal 734101
- Phone: +91 93301 44796
- Currency: INR (₹). **No GST for now.** Keep a `taxEnabled` setting (default off) so it can be added later without a rewrite.

## Hard requirements
1. **Fully offline** on **Windows 11**. No network calls, no CDN fonts, no telemetry, no auto-update. Everything is bundled.
2. **No database.** All data lives in one Excel workbook, `Documents\KinleyBilling\kinley-data.xlsx`, with sheets: `Settings`, `Rooms`, `Menu`, `Guests` (stays), `Orders` (line items), `Payments` (advances and settlements), `Bills`. Use human-readable headers so the owner can open it in Excel or LibreOffice.
3. **Data safety comes first:**
   - Write atomically: write a temp file, then rename it.
   - Make a dated backup in `KinleyBilling\backups\` on the first save of each day, and keep 60 days.
   - If the workbook is locked because Excel has it open, show a clear "Close the file in Excel, then retry" message. Never lose the pending change; queue it in memory and in a journal file until it is saved.
   - A bill, once issued, is never edited. Corrections are a cancel plus a new bill, and the old bill is kept with the status `cancelled`.
4. **Printing:** a clean A4 bill (`@page { size: A4 }`) printed through the Windows print dialog, with "Save as PDF" also working. The bill shows:
   - hotel header
   - bill number (sequential, `KH-0001`) and date/time
   - guest name, phone, room and type, check-in/out, nights
   - room charges (nights × rate)
   - itemised food (date, item, qty, rate, amount)
   - subtotal, discount, advance(s) paid, balance due, payment mode
   - "Thank you" footer
5. **One user, no login.**

## Features
- **Rooms:** 3 types: View room, 4 bedded room, Deluxe room. The number of rooms per type and the per-night rate are editable in Settings and the `Rooms` sheet. The rate is captured at check-in, so later price changes don't alter running stays.
- **Menu** (prices are editable, and the owner sets them on first run): Fish thali, Chicken thali, Veg thali, Egg thali, Chicken curry, Paneer sabji, Fish curry, Aloor dum, Aloor paratha, Bread & butter, Tea, Coffee. Items can be added, renamed or deactivated, never hard-deleted.
- **Check-in:** guest name, phone, ID (optional), room, number of guests, check-in date, expected check-out, and an **advance** (amount + mode: cash/UPI/card/bank transfer, + note). Several advances are allowed per stay. An advance can be taken before arrival (a booking with an advance).
- **Dashboard:** all occupied rooms at once, each with the guest, nights so far, running total, advance paid and balance. Use big touch-friendly tiles, and keep it fast with 0–50 active stays.
- **Add food to a room** in at most 3 clicks from the dashboard, with qty steppers.
- **Walk-in restaurant bill:** no room; add items, take payment, print.
- **Checkout:**
  - Nights = calendar nights between the check-in and check-out dates, with a minimum of 1 and a manual override.
  - Optional discount (₹ or %).
  - The advance is deducted and the final payment is recorded. The bill is generated and printed, and the room becomes free.
- **History:** search bills by number, name, phone or date. Reprint any bill, marked "DUPLICATE". Show a day's summary (collections by payment mode).

## Stack (recommended; justify any change in docs/decisions.md)
- Electron + TypeScript strict + a lightweight UI (React or Svelte, all assets bundled) + `exceljs` for the workbook.
- Package with electron-builder into a Windows x64 installer (NSIS) and a portable .exe. If cross-building from macOS needs Wine, document it and also ship the portable zip.
- Money is stored in integer paise, never floats.
- The design follows the `impeccable` + `ui-ux-pro-max:ui-ux-pro-max` skills: warm, calm, readable at a front desk, large text, and works with keyboard and mouse.

## Definition of done
- Typecheck, lint and tests pass. The tests cover the billing maths (nights, discount, advances, balance, rounding), the workbook round-trip, the locked-file path and the backup rotation.
- A README with "Install on the hotel PC", "Where your data lives", "How to back up" and "How to change prices".
- A sample printed bill exported to `docs/sample-bill.pdf`.
- Set status to `ready-for-qa` with the build/run commands, then commit.
