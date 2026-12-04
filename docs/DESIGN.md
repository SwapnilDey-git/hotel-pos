# Kinley Homestay Billing: design direction

## Direction

The owner chose the **category standard** (a conventional billing/POS app) over a themed world, with the bar "something simple and easy to use, so people who aren't very technical can use it clearly and efficiently." That means:

- Plain words on every button ("Add food", "Check out", "Take advance", "Print bill"). No jargon like "folio" or "settle".
- One obvious primary action per screen, always in the same place (bottom-right of the working panel).
- The money is shown plainly. Every number on screen is the number that prints.

## Scene, and why it's a light theme

A front desk in a Darjeeling homestay works in daylight from a window, on a laptop, often at arm's length while talking to a guest. That calls for a light theme on a warm stone ground with high-contrast ink. This product deliberately departs from the suite's dark-first tokens: it is a client product for a hotel, and its bills print on white paper.

## Tokens (`src/renderer/styles/tokens.css`)

| Role | Value | Use |
|---|---|---|
| ground | `#F4F2ED` | app background |
| surface | `#FFFFFF` | panels, tiles, inputs |
| surface-2 | `#ECE9E1` | toolbars, free-room tiles, table headers |
| border | `#D9D4C8` | 1px rules |
| ink | `#1E2320` | body text (15.9:1 on surface) |
| ink-muted | `#575E58` | secondary text (6.6:1 on surface) |
| primary | `#1D6A50` | primary buttons, current nav, occupied tile rule (6.6:1 with white) |
| primary-soft | `#E2EFE8` | selected items, quantity chips |
| due | `#A4480B` | balance due (5.9:1) |
| danger | `#B42318` | cancel, errors, CANCELLED stamp |
| ok | `#1E7340` | "All saved", fully paid |

- **Type:** Inter (bundled with `@fontsource-variable/inter`, no CDN). Base size 17px with a 1.2 ratio: 14 / 17 / 20 / 24 / 29 / 35. Money and IDs use `font-variant-numeric: tabular-nums`. Weights 400/600/700 only.
- **Spacing:** 4px base: 4, 8, 12, 16, 24, 32, 48.
- **Radius:** 10px for controls, 14px for tiles/panels.
- **Targets:** at least 44px tall. Primary buttons are 52px, steppers 48px.
- **Icons:** `lucide-react` (bundled SVG), 20px, stroke 2. Every icon sits next to a text label.
- **Motion:** 150–200ms ease-out on hover, press and panel open. Disabled under `prefers-reduced-motion`.

## Screens

1. **Rooms (home):** a status line ("4 of 9 rooms occupied · 1 arriving · ₹ collected today"), then the room grid sorted by room number.
   - **Occupied tile:** a green top rule; room number (29px) and type; guest name; "Night 3"; running total, advance and a balance line in `due` colour; two full-width buttons, **Add food** and **Check out**. Clicking the tile body opens the stay.
   - **Free tile:** muted with a "Check in" button.
   - **Arriving bookings:** listed above the grid.
   - **Bills being corrected:** a separate strip.
   - **Grid size:** `repeat(auto-fill, minmax(260px, 1fr))`: 4–5 columns on a laptop, 1 at 390px.
2. **Add food (side panel, ≤3 clicks):** the menu as big item buttons with name and price. Clicking an item adds 1, and the line gets −/+ steppers. **Add to room 104** is the primary action. Esc closes the panel.
3. **Check in:** a single-column form with visible labels: guest, phone, ID (optional), room, number of guests, check-in date, expected check-out, and an optional advance block (amount, mode, note). A future check-in date makes it a booking, and the submit label changes to say so.
4. **Stay:** guest details, food lines (remove before checkout), advances (+ Take advance), and Check out.
5. **Check out:** two columns. On the left are the controls: nights (auto, with an override), discount (₹/%), payment mode and amount received. On the right is the live bill preview. The primary action is **Issue bill**, which then opens the bill with a Print button.
6. **Walk-in:** the menu grid on the left and the cart with steppers on the right, then payment, then **Issue bill**.
7. **Bills:** search (number, name, phone) plus a date filter, and a table of bills. Cancelled bills are greyed with a CANCELLED tag. The day summary shows collections by payment mode.
8. **Bill view:** the A4 sheet at screen scale with Print, Save as PDF and Cancel bill actions. Reprints carry DUPLICATE.
9. **Settings:** hotel details, rooms (count and rate per type), menu (add, rename, price, deactivate), tax toggle, and data (folder, open folder, back up now).

## States

- **First run:** if any rate or price is still ₹0, a welcome screen asks for prices before anything else, and a banner stays until they are set.
- **Empty:** no occupied rooms shows "No guests in yet. Check in a guest to start their bill." with the button; no bills shows guidance on where bills appear.
- **Saving:** a quiet "All saved ✓" sits in the top bar. If the workbook is locked, a persistent amber banner says "Your changes are safe but not yet saved to the Excel file. Close kinley-data.xlsx in Excel, then press Retry." It has a Retry button and a count of pending changes.
- **Errors:** messages appear next to the field and name the fix.
- **Loading:** the data loads once at start into a skeleton; after that everything is instant, because all state is in memory.

## Responsive behaviour

On a laptop (1366–1920) the top bar holds all nav. Under 900px, checkout and walk-in stack into one column. At 390px the nav wraps to two rows, the tiles go to one column and panels go full-width.

## Printed bill (A4)

- `@page { size: A4; margin: 14mm }`, black on white with hairline rules and no colour fills.
- **Header:** hotel name and address on the left; the bill number (large) and date/time on the right.
- **Guest block:** guest, phone, room and type, check-in/out and nights.
- **Room charges row:** nights × rate.
- **Food table:** date, item, qty, rate and amount.
- **Totals column:** subtotal, discount, (tax), round off, total, advance(s) paid, paid now with its mode, and balance due.
- **Marks:** a DUPLICATE watermark on reprints and a CANCELLED stamp on cancelled bills.
- **Footer:** "Thank you for staying with us".
