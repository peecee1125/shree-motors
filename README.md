# Shree Motors

A simple phone-first app for keeping photos of car service bills, searchable by car registration number.
Built for the iPhone SE (2nd gen) screen with large buttons and text, in English and Hindi.

## What it does

- **Add Bill** – type the car number, take or pick one or more photos (one per bill page), optionally set the bill date, and save.
- **Find Bills** – search by the full car number (`MH12AB1234`, spaces and dashes are ignored) or just the **last 4 characters** (`1234`). One match opens that car's bills directly; several matches show a list of cars.
- Each car shows all its bills, newest first. Bills are dated by the bill date if entered, otherwise by the upload date.
- Fix mistakes: **change the car number** on a bill, or **delete** a bill (it's hidden from the app; the photo files stay on disk).
- One shared workshop password. Phones stay signed in for 30 days.
- English / हिंदी toggle at the top right, remembered on each phone.

Photos are resized on the phone to about 2200px JPEG before upload, so uploads stay quick over mobile data and bills stay readable.

## Run locally

Requires Node.js 22.13 or newer.

```sh
npm install
cp .env.example .env   # then set APP_PASSWORD
npm run dev
# open http://localhost:3000, or http://<this-computer's-ip>:3000 from a phone on the same Wi-Fi
```

Photos and the database are saved in `./data`.

Run the tests with `npm test`.

## Deploy on the TerraMaster NAS (Docker)

1. Copy this folder to the NAS (or `git clone` it there).
2. `cp .env.example .env` and set `APP_PASSWORD`.
3. In `docker-compose.yml`, point the `./data` volume at the NAS folder that should hold the database and photos.
4. `docker compose up -d --build`
5. In Cloudflare Zero Trust, add a public hostname to your tunnel pointing at `http://<nas-ip>:3000`
   (or `http://shree-motors:3000` if `cloudflared` runs in the same Docker network).

On the iPhone, open the public URL in Safari, then **Share → Add to Home Screen** so it opens like an app.

### Backups

Everything lives in the data folder: `shree-motors.db` (SQLite) and `photos/YYYY/MM/*.jpg`. Back up that folder.

## Configuration

See [.env.example](.env.example). `PHOTOS_DIR` can put photos on a different volume than the database.

## Not yet built

- Bulk import of old bills with automatic number-plate reading (the database already has a `source` column for this).
- Separate staff logins.
