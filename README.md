# PREETISINGHARTS: simple site

Original paintings by Preeti Singh. A small Node.js (Express) site with a MySQL/MariaDB database, built to run on Hostinger.

**Pages:** Home, Shop (filter by style), one page per painting, About, How buying works (shipping, all sales final, questions), Contact, Privacy, Terms.
**Buying:** visitors press *Enquire* → the message is saved in the database and emailed to Preeti → she replies with a payment link (Stripe/PayPal). No cart, no accounts.
**Admin** (`/admin`, one password): add or edit paintings, upload photos (resized automatically), mark sold or hidden, read enquiries.

The old full site (repo `loom-and-ochre`, at `D:\loom-and-ochre`) is kept unchanged as a backup of every extra feature.

## Put it on Hostinger

1. **Database.** In hPanel go to *Databases → MySQL Databases* and create a database and user. Note the database name, user and password.
2. **Email (optional, recommended).** Enquiries are emailed through `preetisingharts@gmail.com`. In that Google account turn on 2-Step Verification, then create an *App password*; that is the `SMTP_PASSWORD`.
3. **App.** In *Websites → Add website → Node.js app*, upload `preetisingharts-site.zip` (or connect the GitHub repo).
   - Node version: 20 or 22
   - Entry file: `server.js`
   - Start command: `npm start` (install: `npm install`)
4. **Environment variables.** Add these in the app's settings (the full list, with comments, is in `.env.example`):
   - `DB_HOST` (usually `localhost`), `DB_NAME`, `DB_USER`, `DB_PASSWORD`
   - `ADMIN_PASSWORD`: a long password for `/admin`
   - `SESSION_SECRET`: any long random text
   - `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER=preetisingharts@gmail.com`, `SMTP_PASSWORD`, `OWNER_EMAIL` (where enquiries go)
   - Optional (already set to @preetisingharts): `INSTAGRAM_URL`, `YOUTUBE_URL`, `PUBLIC_EMAIL`, and `UPLOADS_DIR` (see below)
5. **Deploy.** On first start the app creates its tables and loads the 11 starting paintings with their photos. Then open `/admin` and sign in.
6. **Domain.** Point `preetisingharts.com` to the app in hPanel and turn on the free SSL.

**Uploaded photos:** photos added in Admin are saved in `public/uploads` by default. If a redeploy on Hostinger replaces the app folder, those photos would be lost. To be safe, set `UPLOADS_DIR` to a folder outside the app, for example `/home/<your-user>/psa-uploads`.

**Backups:** in hPanel, back up the database (phpMyAdmin → Export) and the uploads folder from time to time.

## Free preview on Render

For showing the site before launch. Render's free plan sleeps after 15 minutes without visitors (the next visit takes about a minute to wake it) and wipes uploaded files on every restart. The 11 starting photos are rebuilt automatically on start, but **photos uploaded in Admin on the preview will disappear**, so collect changes as notes instead of editing in Admin.

1. **Free MySQL-compatible database** at [tidbcloud.com](https://tidbcloud.com): create a free **Starter** cluster (AWS N. Virginia, us-east-1, next to the Render service). Under *Connect* (Public), generate a password and note host, port (4000) and user. Use the database `test`.
2. Push this repo to GitHub.
3. On [render.com](https://render.com): *New → Blueprint* → pick the repo. It reads `render.yaml` and asks for:
   - `ADMIN_PASSWORD`: a password for `/admin`
   - `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`: from TiDB Cloud
   - `DB_SSL_CA`: leave empty (only needed for providers with a private certificate)
4. Deploy. The first start creates the tables and loads the paintings. The preview is hidden from Google (`NOINDEX=true`).

## Run it on this PC

```
docker run -d --name psa-mariadb -e MARIADB_ROOT_PASSWORD=rootpw -e MARIADB_DATABASE=psa -e MARIADB_USER=psa -e MARIADB_PASSWORD=psapw -p 33306:3306 mariadb:10.11
copy .env.example .env      (then fill in: DB_HOST=127.0.0.1, DB_PORT=33306, DB_NAME=psa, DB_USER=psa, DB_PASSWORD=psapw, ADMIN_PASSWORD, SESSION_SECRET, PORT=3100)
npm install
npm start                   → http://localhost:3100
```

## Tests

Needs a second, empty database `psa_test` that the `psa` user can use:

```
docker exec psa-mariadb mariadb -uroot -prootpw -e "CREATE DATABASE IF NOT EXISTS psa_test; GRANT ALL ON psa_test.* TO 'psa'@'%';"
npm test
```

The tests cover every public page, the style filter, the enquiry form (saving, bad input, spam trap, rate limit), admin sign-in, blocking forms posted from other sites, safe display of messages, and adding/editing/selling/hiding/deleting a painting with photo uploads.

## Still to fill in

Prices, sizes and medium are carried over from the old site and still need Preeti's confirmation; so do the About text, her photo, her Instagram link, and the policy wording (New Jersey sales tax; returns: all sales final, confirmed by the owner).
