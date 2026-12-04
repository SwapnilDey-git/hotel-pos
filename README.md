# Kinley Homestay Billing

Billing for Kinley Homestay, Darjeeling. It works fully offline on a Windows 11 laptop and covers:

- the rooms board
- check-in with advances
- food to a room
- walk-in restaurant bills
- checkout with a printed A4 bill
- bill history

It needs no internet, no login and no database. Everything is kept in one Excel file that you can open yourself.

Optionally, bills can also be copied to your own free Supabase project, so the owner can see them on a phone. See [See bills online](#see-bills-online-optional).

See a sample printed bill: [docs/sample-bill.pdf](docs/sample-bill.pdf).

---

## Install on the hotel PC

You will get one of these three files. Use whichever is easiest:

| File | What it is |
|---|---|
| `Kinley-Billing-Setup-1.0.0.exe` | **Recommended.** A normal installer that adds a desktop and Start-menu shortcut called **Kinley Billing**. |
| `Kinley-Billing-Portable-1.0.0.exe` | A single file that runs without installing, for example from a USB drive. |
| `Kinley-Billing-1.0.0-win-x64.zip` | The same app as a folder. Unzip it anywhere and run `Kinley Homestay Billing.exe`. |

Steps for the installer:

1. Copy `Kinley-Billing-Setup-1.0.0.exe` to the laptop and double-click it.
2. Windows may show **"Windows protected your PC"**, because the app is not signed with a paid certificate. Click **More info**, then **Run anyway**. This happens only once.
3. Choose **Only for me**, keep the suggested folder, and click **Install**.
4. Open **Kinley Billing** from the desktop.
5. On first start, the app asks for the room rate for each room type and the price of each menu item. Fill them in and click **Save and start**. You can also click **Do this later** and set them in **Settings**.

The app never updates itself and sends nothing anywhere, unless you switch on the online copy of bills (below). Even then it sends only bills, without guest phone or ID numbers.

### Printing

After checkout, the bill opens with the **Print** button ready. The normal Windows print dialog opens.

- To print on paper, choose the A4 printer.
- To make a PDF, for example to send on WhatsApp, click **Save PDF** next to Print, or choose **Microsoft Print to PDF** in the print dialog.
- To reprint an old bill, find it in **Bills**. Reprints are marked **DUPLICATE**.

If the bill prints with extra header or footer text, untick **Headers and footers** under **More settings**.

---

## Where your data lives

Everything is in one folder:

```
Documents\KinleyBilling\
├── kinley-data.xlsx              ← all your data
├── pending-changes.journal       ← only while a change is waiting to be saved
└── backups\
    ├── kinley-data-2026-12-04.xlsx
    ├── kinley-data-2026-12-05.xlsx
    └── …                          (one per day, kept for 60 days)
```

To open this folder, go to **Settings → Your data → Open data folder**.

`kinley-data.xlsx` has one sheet for each kind of record:

| Sheet | What is in it |
|---|---|
| Settings | Hotel name, address, phone, bill number prefix, tax switch (off) |
| Rooms | Room number, type, rate per night, active |
| Menu | Item, price, active (items are hidden, never deleted) |
| Guests | One row per stay: guest, phone, room, the rate captured at check-in, dates, bill number |
| Orders | Every food line: date, item, quantity, rate |
| Payments | Advances and final payments, with mode (cash / UPI / card / bank transfer) |
| Bills | Every bill ever issued, including cancelled ones |

**Opening the file in Excel is safe.** While Excel has it open, Windows locks it, so the app shows a yellow bar: **"Close the file in Excel, then retry."**

- You can keep working while the bar shows.
- Every change is held in `pending-changes.journal`, which survives even a power cut.
- The changes are written as soon as you close Excel and click **Retry**.

**Bills are never changed once issued.** To correct a bill:

1. Open it in **Bills** and click **Cancel bill**, giving a reason.
2. Issue a new bill.

The old bill stays in the file, marked `cancelled`.

Money in the workbook is shown in rupees with paise (for example `3500.00`). Inside the app it is kept as whole paise, so totals never drift.

---

## How to back up

There are two layers of backup:

1. **Automatic.** On the first save of each day, the app first copies the file as it was before today's changes to `backups\kinley-data-YYYY-MM-DD.xlsx`. It keeps 60 days and deletes older backups on its own.
2. **Your own copy.** We recommend doing this once a week:
   1. Plug in a USB drive or open a cloud-synced folder.
   2. Go to **Settings → Your data → Save a backup copy…**
   3. Choose the drive and click **Save**.

**To restore from a backup:**

1. Close the app.
2. Rename the current `kinley-data.xlsx` to something like `kinley-data-broken.xlsx`, so it is kept.
3. Copy the backup you want into `Documents\KinleyBilling\`.
4. Rename the copy to `kinley-data.xlsx`.
5. Open the app.

**To move to a new PC:**

1. Install the app on the new PC.
2. Open it once, then close it.
3. Copy the whole `KinleyBilling` folder over the new one.

---

## How to change prices

**In the app (recommended):** go to **Settings**.

- **Rooms and rates:** change a room's rate per night and click **Save** on that row. You can also add rooms, or switch a room off (for example during repairs).
- **Menu and prices:** change a price or a name and click **Save**. **Hide** removes an item from the food list without deleting its history. **Add an item** adds a new dish.

**How a price change applies:**

- A new room rate applies only to guests who check in after the change. A guest already staying keeps the rate they checked in at.
- A new food price applies to food added after the change. Food already on a guest's bill keeps its price.

**In Excel (if you prefer):**

1. Close the app, or make sure it shows **All saved**.
2. Open `kinley-data.xlsx`.
3. Change **Rate per night (₹)** on the **Rooms** sheet, or **Price (₹)** on the **Menu** sheet.
4. Save, then close Excel.
5. In the app, click **Settings → Your data → Reload after editing in Excel**, or restart the app.

Don't edit the Bills, Payments or Orders sheets by hand. Use **Cancel bill** for corrections.

---

## Bill from the website too (optional)

**Settings → Share with the website** links this PC to your own free Supabase project. The website then runs the same billing app: check-in, food, checkout, restaurant bills and settings, from any phone or computer. Both sides share one set of data.

- The PC keeps working with no internet. Its changes are sent when the connection is back, and the website's changes arrive within half a minute.
- Bills made on the PC are numbered KH-0001…, bills made on the website KHW-0001…, so a number is never used twice.
- If both sides change the same thing at the same moment (for example, both check a guest into room 101), the change that reached the website first is kept and the other side is told.
- Guest ID numbers stay on the hotel PC. Phone numbers are shared, because they print on the bill.
- On the website, any bill can be printed or downloaded as a PDF. Website copies have no DUPLICATE mark.

The one-time setup (Supabase project, accounts, the website) is in **[docs/online-copy.md](docs/online-copy.md)**.

---

## For developers

Requires Node ≥ 20.12.

```bash
npm install
npm run dev          # run the app with hot reload (data goes to ~/Documents/KinleyBilling)
npm run check        # typecheck + eslint/prettier (zero warnings) + tests with coverage + build
npm run sample-bill  # re-render docs/sample-bill.pdf from fixed sample data
npm run dist:win     # release/: NSIS installer, portable exe, x64 zip
npm run dist:dir     # release/win-unpacked only (quickest way to try a Windows build)
npm run web:dev      # the online bill viewer on http://localhost:5180 (needs web/.env.local)
npm run web:build    # static site into dist/web (Vercel uses vercel.json)
```

- The online copy: `src/shared/cloud.ts` (what is sent), `src/main/cloud/sync.ts` (uploads), `supabase/migrations/` (tables and access rules), `web/` (viewer).
- Set `KINLEY_DATA_DIR=/some/folder` to point the app at a different data folder, for example while testing.
- Building the Windows targets on macOS works without Wine. Exactly what it can and cannot do is in [docs/decisions.md](docs/decisions.md#cross-building-for-windows-from-macos).
- Design direction: [docs/DESIGN.md](docs/DESIGN.md). Product context: [PRODUCT.md](PRODUCT.md). Architecture and trade-offs: [docs/decisions.md](docs/decisions.md).
