# CRAZY MOMOS — Public Website

Deploy-ready static website connected to the CRAZY MOMOS Supabase backend.
No build step is required.

## Files

- `index.html` — customer and admin interface
- `styles.css` — mobile-first styling
- `app.js` — Supabase customer/admin logic
- `config.js` — public Supabase Project URL and publishable key

The publishable key is intended for browser use. Access to data is controlled
by Supabase Row Level Security policies. Never put a service-role/secret key
or database password in this website.

## Private GitHub repository + deploy

Keep the code private:

1. On GitHub, choose **New repository**.
2. Repository name: `crazy-momos-website`.
3. Select **Private**. Do not select Public.
4. Create the repository, then upload these files to the repository root:
   `index.html`, `styles.css`, `app.js`, `config.js`, `README.md`,
   `.gitignore`.
5. In Vercel, choose **Add New → Project → Import Git Repository** and
   select the private repository. Authorize Vercel's GitHub app only for
   this repository if GitHub asks.
6. Framework preset: **Other**. Root Directory: `./`.
   Leave Build Command empty. Output Directory: `.`.
7. Deploy. Future pushes to the main branch will redeploy automatically.

Netlify can also import the same private GitHub repository:
**Add new site → Import an existing project → GitHub**. Leave the build
command empty and set the publish directory to `.`.

A private repository keeps the source code private on GitHub. The deployed
website files still run in the customer's browser, so the publishable key in
`config.js` is visible there by design; Supabase RLS protects the data.
Never commit a service-role/secret key or database password.

## What works

### Customer

- Shop information, open/closed status, and free-roll threshold
- Live menu from Supabase with photos, categories, prices, and cart quantities
- Free Counter OTP verification: customer enters name + mobile number,
  asks for the 4-digit code at the shop counter, and enters it on the
  website. No SMS/WhatsApp provider and no per-OTP cost. The customer
  session uses Supabase Anonymous Auth, so a verified customer returning
  on the same phone/browser loads their profile without a new code.
- Letters-only customer name validation; digits are rejected
- Customer profile, approved-visit streak, total visits, and free rolls
- Shop-only order submission with a required online-payment screenshot
- Private payment-proof upload and latest approval status
- Star rating submission and public ratings list

### Admin

- Email/password login with an `is_admin` check; non-admins are refused
- Counter OTP tab: pending customer name, mobile number, big 4-digit code,
  expiry time, and cancel-request action. Staff tells the code only to the
  customer standing at the counter after matching name/number.
- Pending payment proofs with customer, order items/total, and signed
  screenshot URL
- Approve/reject actions that update the visit streak through Supabase RPCs
- Customers, orders, and ratings lists
- No-code Menu Setting: add/edit/delete items, prices, categories,
  availability, sort order, and photos
- Settings for free-roll visits and shop open/closed status

## Deploy on Netlify

1. Create a Netlify account and choose **Add new site → Deploy manually**.
2. Drag the entire `crazy_momos_web` folder into Netlify.
3. Wait for deployment and open the generated public URL.
4. Test the customer menu and admin login.
5. Create a QR code for the public URL and print it for the shop counter.

For Git-based deployment, set the publish directory to this folder and leave
the build command empty.

## Deploy on Vercel

1. Create a Vercel project from the folder/repository containing this site.
2. If this folder is inside a larger repository, set **Root Directory** to
   `crazy_momos_web`.
3. Framework preset: **Other**.
4. Leave **Build Command** empty.
5. Output directory: `.` (the folder itself).
6. Deploy and test the generated public URL.
7. Create a QR code for the public URL and print it for the shop counter.

## Required external setup

1. **Free Counter OTP setup (2 steps, both required):**
   - Run `counter_otp_migration.sql` once in Supabase Dashboard →
     **SQL Editor → New query → Run**. It adds the verified flag, the
     admin-only counter OTP table/RPCs, and restricts orders, payment
     proofs, ratings, and screenshot uploads to verified customers.
   - Enable anonymous sign-ins: Supabase Dashboard →
     **Authentication → Sign In / Providers → Anonymous sign-ins → ON**
     (in some dashboard versions this is under Authentication settings).
   No Twilio, SMS, or WhatsApp provider is needed and OTP cost is zero.
   Limitation, honestly: counter OTP proves the customer is present at the
   shop; it does not prove they own the mobile number. Staff should match
   the name/number in Admin → Counter OTP before telling the code.
   The verified profile is tied to that phone/browser's anonymous session.
   A new phone, a different browser, cleared browser data, or signing in
   as admin on the same browser can lose that session; because the mobile
   number is unique to the old profile, the customer will then need admin
   help in Supabase to release/fix the old profile before verifying again.
   Customers should not clear browser data for the shop website.
2. **Menu and prices:** The menu starts empty. The admin must add items,
   photos, and prices from **Admin → Menu Setting**.
3. **Admin account:** Use the Supabase Auth admin email/password created during
   backend setup. Customers cannot access the admin dashboard.
4. **Database password rotation:** A direct database connection string was
   shared in chat during setup. Rotate/reset that database password in
   Supabase. The website does not use it.
5. **Hosting/domain:** Deploy to Netlify/Vercel first; connect a custom domain
   later if required, then regenerate the shop QR code for the final URL.

## Local preview

Serve the folder with any static file server, for example:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`. Opening `index.html` directly may work in
some browsers, but a local server is the reliable preview method.
