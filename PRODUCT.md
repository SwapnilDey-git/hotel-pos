# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(An Electron desktop app for Windows 11. The UI is a bundled web renderer with no network access.)

## Stack

Electron + TypeScript (strict) + React, bundled with Vite; `exceljs` for the workbook; electron-builder for the Windows NSIS installer and the portable exe. This was pinned by the project brief (CLAUDE.md).

## Users

The owner and staff of **Kinley Homestay**, a small family-run homestay on Hill Cart Rd in Darjeeling. They work at the front desk on a laptop (mouse + keyboard, sometimes a trackpad). The screen size varies, so the layout must be responsive. They use the app between other jobs: greeting guests, taking food orders from the kitchen, settling up at checkout. They are not accountants or "software people".

## Product Purpose

The app runs day-to-day billing with no internet: who is in which room, what each guest has eaten, how much advance they paid, and a clean printed A4 bill at checkout. It also handles walk-in restaurant bills. Success means checkout takes under a minute, the bill is right the first time, and no data is ever lost.

## Positioning

The app works fully offline. All its data lives in a plain Excel workbook the owner can open themselves, so there is no database, account, or subscription. Issued bills are immutable.

## Operating Context

- The front desk has an A4 inkjet/laser printer and uses the Windows print dialog ("Save as PDF" also works, so bills can be shared on WhatsApp).
- The owner may open `kinley-data.xlsx` in Excel to look around, which can lock the file.
- There are 3 room types (View room, 4 bedded room, Deluxe room) with editable counts and rates, and a short home-style menu (thalis, curries, tea, coffee).
- Busy moments are mornings (checkouts) and evenings (food orders to rooms).

## Capabilities and Constraints

- Fully offline, with no network calls, CDN fonts or telemetry.
- One user and no login.
- Money is integer paise and the currency is INR (₹). There is no GST for now (a `taxEnabled` setting exists, off by default).
- Bill numbers run `KH-0001…`. A bill is never edited; it is cancelled and reissued.
- The UI is in English.

## Brand Commitments

- Name: Kinley Homestay. Address: 27H4+3GJ, Hill Cart Rd, near Tara Mandir, Nimki Dara, Darjeeling, West Bengal 734101. Phone: +91 93301 44796.
- There is no logo; the bill uses a typographic header.
- The brief asks for a tone that is "warm, calm, readable at a front desk, large text".

## Evidence on Hand

There are no photos, logo, or real prices. The owner sets menu prices and room rates on first run, so the UI must not invent "real" prices. Seed values are clearly placeholders the owner edits.

## Product Principles

1. Never lose a rupee or a record: data safety beats every other concern.
2. The common action is the big one: adding food to a room and checking out are a few clicks from the dashboard.
3. The owner can always see and open their own data.
4. Show the money plainly: every number on screen adds up to what prints.

## Accessibility & Inclusion

Large text and big targets for a busy front desk, full keyboard use with visible focus, and WCAG AA contrast. The bill must stay readable when printed in black and white.

## Standing Design Preference

The owner chose the category standard (a conventional billing/POS look) over a themed world, on 2026-12-04. Bar: "something simple and easy to use, so people who aren't very technical can use it clearly and efficiently." Plain words, obvious buttons, no jargon, no decorative theme.
