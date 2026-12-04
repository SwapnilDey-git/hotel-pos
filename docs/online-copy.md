# Online copy of bills (Supabase + a small website)

The billing app keeps working exactly as before, offline, with the Excel file on the hotel PC as the
main copy. If you switch this on, every bill is **also** copied to your own free Supabase project,
and a small website lets the owner see and print bills from a phone or another computer.

- **One way only.** The hotel PC sends bills up. Nothing online can change, add or delete bills on
  the hotel PC.
- **Bills only.** Rooms, guests still staying, food orders and advances are not uploaded. Bills are,
  including cancelled ones (marked cancelled).
- **Private details stay at the hotel.** Guest phone numbers, ID-proof numbers and payment notes are
  never sent. The database refuses any bill carrying a phone number.
- **No internet? No problem.** Bills wait on the PC and are copied when the connection is back.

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
   Both are safe to run again.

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
     ('OWNER-UID-HERE', 'viewer');
   ```

   Anyone else who should see bills gets their own user and a `viewer` row. To remove someone,
   delete their user.

## 4. Connect the hotel PC

1. In Supabase, open **Project Settings → API Keys** and copy the **Project URL** and the
   **publishable key** (`sb_publishable_…`; older projects call it the `anon` key). Both are safe
   to share: the database rules decide what each signed-in account may do.
2. In the billing app: **Settings → Online copy of bills**. Fill in the Project URL, the publishable
   key, and the **front-desk** email and password, then click **Connect**.
3. The status should change to **Up to date** within a minute. Every existing bill is copied the
   first time.

The password is stored encrypted on that Windows account (Windows DPAPI). **Turn off** stops copying.
Bills already online stay there.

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

On any bill, **Download PDF** saves an A4 PDF straight to the phone or computer, and **Print** opens
the normal print dialog.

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
- **Day totals online** count bills and money **paid at checkout**. Advances are taken before the
  bill, so for the full day's collections by cash/UPI/card use **Bills → Day summary** on the hotel PC.
- **If the status says "Needs attention":** the message says what to fix (wrong password, account
  not in `app_users`, table missing). After fixing it, click **Turn off**, then connect again.
- **Moving to a new PC:** connect again on the new PC. Bills already online are not duplicated:
  each bill number is stored once.
- **Testing without Supabase:** `supabase start` (Supabase CLI) runs a local copy at
  `http://127.0.0.1:54321`. The app accepts that address too.
