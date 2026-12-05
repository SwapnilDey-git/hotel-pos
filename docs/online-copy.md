# Billing on the website as well (Supabase + a website)

The billing app on the hotel PC keeps working exactly as before, offline, saving to the Excel file.
If you switch sharing on, the PC and a website share **one set of data** through your own free
Supabase project. Staff can then check guests in, add food, check out and print bills from either.

- **Both ways.** A bill made on the website shows up on the PC (and in its Excel file), and the
  other way round. The PC picks up website changes every half minute while it is on.
- **The PC never waits for the internet.** Its changes queue up and are sent when the connection is
  back. The website needs the internet to make changes.
- **Bill numbers never clash.** PC bills are KH-0001, KH-0002…; website bills are KHW-0001…
- **When both sides change the same thing at once**, whichever reached the website first wins; the
  other side shows "… was not kept" with the reason, and the person enters it again if needed.
- **ID numbers stay at the hotel.** Guest ID-proof numbers are never sent (the database refuses
  them). Phone numbers are shared, since they print on the bill.
- **Nothing is ever deleted online.** Every change is kept in order in the `ops` table.

Setting it up takes about 20 minutes, once.

---

## 1. Create the Supabase project (free)

1. Go to [supabase.com](https://supabase.com), sign up, and click **New project**.
2. Name it `kinley-billing`, choose a strong database password (save it somewhere safe; the app does
   not need it), and pick the region **Mumbai (ap-south-1)**.
3. Wait for the project to start.

## 2. Create the tables

1. In the project, open **SQL Editor → New query**.
2. Paste everything from `supabase/migrations/20261205000000_bills.sql` and click **Run**.
3. New query again: paste `supabase/migrations/20261205010000_keepalive.sql` and click **Run**.
4. New query again: paste `supabase/migrations/20261206000000_shared_ops.sql` and click **Run**.
   All three are safe to run again.

## 3. Close sign-ups and make two accounts

1. **Authentication → Sign In / Providers → Email**: turn **off** "Allow new users to sign up".
   Only the accounts you create can sign in.
2. **Authentication → Users → Add user → Create new user**, twice, with **Auto Confirm User** ticked:
   - the **front-desk account**, for example `frontdesk@yourdomain`, with a long random password.
     Only the hotel PC uses it.
   - the **owner account**: the owner's own email and password, for the website.
3. Copy each user's **UID** from the Users list, then in the **SQL Editor** run (with the real UIDs):

   ```sql
   insert into public.app_users (user_id, role) values
     ('FRONT-DESK-UID-HERE', 'sync'),
     ('OWNER-UID-HERE', 'staff');
   ```

   Roles: `sync` is the hotel PC, `staff` may bill on the website, `viewer` may only look. Anyone
   else gets their own user and a row. To remove someone, delete their user.

## 4. Connect the hotel PC

1. In Supabase, open **Project Settings → API Keys** and copy the **Project URL** and the
   **publishable key** (`sb_publishable_…`; older projects call it the `anon` key). Both are safe
   to share: the database rules decide what each signed-in account may do.
2. In the billing app: **Settings → Share with the website**. Fill in the Project URL, the publishable
   key, and the **front-desk** email and password, then click **Connect**.
3. The status should change to **Up to date**. The first PC to connect becomes the starting point:
   its rooms, prices, guests and bills go online. If the website already has data (it was started
   there, or this is a new PC), the PC takes the online data instead, after saving a copy of its
   own file in the backups folder as `kinley-data-before-sharing-<date>.xlsx`.

The password is stored encrypted on that Windows account (Windows DPAPI). **Turn off** stops
sharing; the PC keeps its data, and anything not yet sent stays only on the PC.

While sharing is on, the app is the place to make changes. Prices, room rates and hotel details
edited in the Excel file are still picked up (and shared). Edits to guests, food, payments or bills
made in Excel are not used, and the app says so.

## 5. Put the website online (free)

The website is a plain static site in `web/`. It talks to Supabase directly, so any static host
works. Vercel is set up already (`vercel.json`):

1. Push this repository to GitHub (private is fine), then on [vercel.com](https://vercel.com) click
   **Add New → Project** and import it. Keep the settings it finds (`vercel.json` sets the build).
2. Under **Environment Variables**, add:
   - `VITE_SUPABASE_URL`: the Project URL
   - `VITE_SUPABASE_PUBLISHABLE_KEY`: the publishable key
3. Click **Deploy**. Open the address Vercel gives you, and sign in with the **owner** account.
4. Nothing else to set up for the daily check-in: `vercel.json` adds a Vercel Cron job that calls
   `/api/keepalive` once a day (08:00 IST). It runs one tiny query (`keepalive()`, which reads no
   data), so Supabase sees activity even when the hotel PC is off.

Sign in with a `staff` account to bill. On any bill, **Download PDF** saves an A4 PDF straight to
the phone or computer, and **Print** opens the normal print dialog. If nothing is online yet, the first
staff sign-in starts the data on the website and opens the price setup.

To build it yourself instead: put the two values in `web/.env.local` (see `web/.env.example`), run
`npm run web:build`, and upload the `dist/web` folder to any static host.

The site is marked "noindex" so search engines do not list it. It is still a public address, so the
login is what protects it: use a strong owner password.

---

## Good to know

- **Free plan pausing.** Supabase pauses free projects that see too little activity for about a week.
  Two things keep it awake: the hotel PC checks in at least every 12 hours while it is on, and the
  website's daily cron job checks in even when the PC is off. Supabase does not promise that this is
  always enough; only the Pro plan is never paused. If it does pause, the app shows "Supabase is busy
  or paused" and keeps the bills. Click **Resume project** in the Supabase dashboard (possible for up
  to a year) and the waiting bills go up on their own.
- **If the status says "Needs attention":** the message says what to fix (wrong password, account
  not in `app_users`, table missing). After fixing it, click **Turn off**, then connect again.
- **Moving to a new PC:** connect on the new PC; it takes the shared data from the website.
- **Updating from the earlier one-way copy:** after installing this version, connect again in
  Settings (the app asks for it). Run `20261206000000_shared_ops.sql` first; it also turns existing
  `viewer` accounts into `staff`.
- **Testing without Supabase:** `supabase start` (Supabase CLI) runs a local copy at
  `http://127.0.0.1:54321`. The app accepts that address too.
