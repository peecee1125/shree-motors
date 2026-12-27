# Shree Motors

A simple phone-first web app for keeping photos of car service bills, searchable by car registration number.
Designed for the iPhone SE (2nd gen) screen, with large buttons and text for elderly users, in English and Hindi.

## How it works

Screenshots are at iPhone SE (2nd gen) resolution (750×1334). They are generated from the real app by
`npm run screenshots`.

| Sign in | Home | Add a bill |
|:---:|:---:|:---:|
| <img src="docs/screenshots/01-sign-in.png" width="230"> | <img src="docs/screenshots/02-home.png" width="230"> | <img src="docs/screenshots/03-add-bill.png" width="230"> |
| One shared workshop password. Phones stay signed in for 30 days. | Two big choices: **Add Bill** and **Find Bills**. | Type the car number, add photos, optionally set the bill date. Fits one screen. |

| One photo per page | Saved | Full-screen viewer |
|:---:|:---:|:---:|
| <img src="docs/screenshots/04-add-bill-with-photos.png" width="230"> | <img src="docs/screenshots/05-bill-saved.png" width="230"> | <img src="docs/screenshots/06-photo-viewer.png" width="230"> |
| **Take photo** opens the camera, **From gallery** picks one or more saved photos. Wrong page? Tap its red **✕**. | Clear confirmation, then the bill is shown. | Pinch to zoom, swipe or tap **Next ›** for the next page, big **✕ Close**. |

| Find bills | Search by last 4 digits | A car's history |
|:---:|:---:|:---:|
| <img src="docs/screenshots/07-find-bills.png" width="230"> | <img src="docs/screenshots/08-search-last-4-digits.png" width="230"> | <img src="docs/screenshots/09-car-history.png" width="230"> |
| Recently added bills are shown under the search box. | Full number, part of it, or just the last 4. Spaces, dashes and look-alikes (O/0, I/1, B/8) don't matter. | All bills for the car, newest first. |

| Duplicate warning | Fix a wrong number | Delete a bill |
|:---:|:---:|:---:|
| <img src="docs/screenshots/10-duplicate-warning.png" width="230"> | <img src="docs/screenshots/11-change-car-number.png" width="230"> | <img src="docs/screenshots/12-delete-bill.png" width="230"> |
| Asks before saving a second bill for the same car on the same date. | Change the car number on a bill. | Always asks first. Photos stay on disk. |

| Backup & sign out | Sign out asks first | हिंदी |
|:---:|:---:|:---:|
| <img src="docs/screenshots/13-backup-and-sign-out.png" width="230"> | <img src="docs/screenshots/14-sign-out-confirm.png" width="230"> | <img src="docs/screenshots/15-home-hindi.png" width="230"> |
| Automatic nightly backup, plus **Back up now**. Sign out is kept here, away from everyday buttons. | So nobody gets locked out by a stray tap. | English / हिंदी switch at the top right, remembered per phone. |

Other details:

- **Built for older eyes and hands:** large text that also follows the iPhone's own text size setting
  (Settings › Display & Brightness › Text Size), strong contrast, every button at least 44pt, and a visible
  press effect on every tap.
- **Photos are made small on the phone** as soon as they are picked (about 2200px JPEG, plus a thumbnail for lists),
  so old phones don't run out of memory and uploads are quick on mobile data. Every photo is stored as JPEG
  (iPhone HEIC is converted), so any browser can show it.
- **Nothing is lost by accident:** the car number, date and photos are kept on the phone until the bill is saved,
  so going Back, switching language or closing Safari doesn't lose them.
- **Works with a weak signal:** if there's no internet when **Save** is pressed (or the upload stalls), the bill is
  kept on the phone and uploads by itself when the connection is back. A yellow note shows how many are waiting.
- **Home Screen app:** add it from Safari (Share › Add to Home Screen) for a full-screen app with its own icon.
- **Passkeys (fingerprint / Face ID):** the owner adds a passkey on each phone in **Admin › Passkeys** (on that
  phone). After that, the login page shows a big **Sign in with passkey** button on that phone. Removing a phone's
  passkey signs that phone out at once. Passkey sign-ins stay valid when the password is changed; password sign-ins don't.
  Passkeys need HTTPS (or `localhost` when testing), so they don't work at `http://<nas-ip>:3200`.
- **Admin** (Backup & sign out › Open admin, with its own `ADMIN_PASSWORD`): backups, restore, reports, phones,
  passkeys and deleted bills. See [Admin](#admin) below.
- After 10 wrong passwords (or failed passkey checks) an address is blocked for 15 minutes (100 wrong passwords from anywhere blocks all sign-ins for 15 minutes).
- Bills are dated by the bill date if entered, otherwise the upload date in India time.
- Each bill records which phone added, changed or deleted it (each browser gets its own device record,
  e.g. "iPhone · Safari"). Not shown in the app yet; it's there for staff logins and change history later.

## Run it on a computer (for testing)

Needs Node.js 22.13 or newer.

```sh
npm install
cp .env.example .env     # then set APP_PASSWORD (8+ characters is enough for testing)
npm run dev
```

Open <http://localhost:3000>, or `http://<this-computer's-ip>:3000` from a phone on the same Wi‑Fi.
Data is kept in `./data` unless `DATA_DIR`, `PHOTOS_DIR` or `BACKUP_DIR` are set.

## Install on a TerraMaster NAS (Docker + Portainer)

GitHub builds the app image automatically on every push to `main` and publishes it as
`ghcr.io/peecee1125/shree-motors` (Intel/AMD NAS models such as the F4-424 Max). Portainer pulls that image; nothing is
built on the NAS.

| Where | What |
|---|---|
| `/Volume2/docker/shree-motors/` | `docker-compose.yml` and `.env` (the stack definition) |
| `/Volume1/ShreeMotorsApp/db` | database (small) |
| `/Volume1/ShreeMotorsApp/photos` | bill photos (grows ~0.5 MB per page) |
| `/Volume1/ShreeMotorsApp/backups` | automatic backups |

### 1. Prepare the NAS (once)

1. Find the NAS user that should own the files. Over SSH run `id <your-nas-username>` and note `uid` and `gid`.
2. Create the stack folder and copy in [docker-compose.yml](docker-compose.yml) and [.env.example](.env.example)
   (renamed to `.env`), e.g. with File Manager. Edit `.env`:
   - `APP_PASSWORD`: 12+ characters.
   - `PUID` / `PGID`: the `uid` / `gid` from step 1. If it shows `uid=0` (the admin account is root, common on
     TerraMaster), leave these out: the app then runs as the normal user `1000`, and the admin can still open the files.
   - Everything else already defaults to the folders above and port `3200`.

The data folders don't need to exist; the container creates them and gives them to `PUID:PGID` on first start.

### 2. Create the stack in Portainer

1. **Stacks → Add stack**, name it `shree-motors`.
2. **Web editor**: paste the contents of `docker-compose.yml`.
3. **Environment variables**: click **Load variables from .env file** and upload your `.env` (Portainer reads it from
   your computer, so download it from File Manager first), or add `APP_PASSWORD`, `PUID` and `PGID` by hand.
4. **Deploy the stack**.

Check the container's **Logs** in Portainer: it prints the three folders in use. Open `http://<nas-ip>:3200` from a
phone on the same Wi‑Fi and sign in.

### 3. Public URL (existing Cloudflare tunnel)

In Cloudflare **Zero Trust → Networks → Tunnels**, open your tunnel and add a **public hostname**
(e.g. `bills.example.com`) with service **`http://<nas-ip>:3200`**. If your `cloudflared` container is on the same
Docker network as this stack, `http://shree-motors:3000` also works.

Set `PUBLIC_URL` to this address (e.g. `https://bills.example.com`) in the stack's environment variables. Passkeys are
tied to it, so changing it later means every phone has to add its passkey again.

The app trusts the tunnel's forwarded headers automatically (it comes from a private address), so sign-in cookies are
marked secure over HTTPS and login limits apply per real visitor.

### 4. On the iPhones

Open the public URL in Safari, sign in, then **Share → Add to Home Screen**. It then opens full-screen like an app.
Then open **Backup & sign out › Open admin › Passkeys** (admin password), type a name for the phone and tap
**Add passkey for this phone**; from then on it signs in with Touch ID / Face ID.

### Updating the app

Push to `main`, wait for the **Test and publish image** action on GitHub to finish, then in Portainer open the stack and
click **Update the stack** with **Re-pull image** turned on. Bills and photos live in the NAS folders, so updates
don't touch them.

When a new version changes the database layout, the app upgrades it on start, after saving a `before-upgrade`
backup. The log shows `Upgrading the database (schema X to Y)`. An older app version refuses to open an upgraded
database (instead of misreading it); to go back, run the older version and restore the `before-upgrade` backup.

To stay on a known version, set `IMAGE_TAG` to one of the `sha-…` tags listed under the repo's **Packages**, and set it
back to `latest` later.

## Backup and restore

### What gets backed up

The backup folder (`BACKUP_PATH`, or `BACKUP_DIR` outside Docker) holds:

- `snapshots/shree-motors-YYYYMMDD-HHMMSS-<kind>.db`: a safe, complete copy of the database, taken while the app is running.
- `photos/`: a copy of every bill photo. Photos never change, so each backup only copies new ones.

Backups are taken **automatically every night** at `BACKUP_HOUR` (default 2 am India time), whenever someone taps
**Back up now** on the Backup page, and before a database upgrade. They run in the background, so the app stays quick
while photos are copied. The newest `BACKUP_KEEP` (default 30) database copies are kept. Photo copies are never removed.

For protection against fire or theft, also copy the backup folder off the NAS: for example with TerraMaster's backup
app to a USB disk or cloud storage.

**Admin › Backups** lists every backup and can make one, **Check** it (opens it and confirms every photo is in the
backup folder), **Download** the database copy, or **Restore** it.

### Commands

The same from the command line: in Portainer open the `shree-motors` container → **Console** → **Connect**, or over
SSH (on TerraMaster TOS use `docker`, as `sudo docker` may not find it):

```sh
# list backups
docker exec shree-motors backup list

# make a backup now
docker exec shree-motors backup create

# check a backup is complete and readable ("latest" or a name from the list)
docker exec shree-motors backup verify latest
```

Running locally with Node, use `npm run backup -- list` (or `create`, `verify`, `restore`).

### Restore

Easiest: **Admin › Backups › Restore**, then type `RESTORE`. The app swaps the database without stopping. Phones may
have to sign in again.

From the command line (e.g. moving to a new NAS), the app must be stopped first. Over SSH:

```sh
cd /Volume2/docker/shree-motors
sudo docker stop shree-motors
sudo docker compose run --rm --no-deps shree-motors backup restore latest
#   or a specific one:  ... backup restore shree-motors-20261226-020000-auto.db
sudo docker start shree-motors
```

Restore:

1. checks the backup is readable,
2. saves the current database as a `before-restore` backup (so a restore can be undone by restoring that one),
3. copies back any photos missing from `PHOTOS_PATH`,
4. replaces the database.

If the app is still running, restore refuses to run.

**Moving to a new NAS or disk:** install as above with empty `db` and `photos` folders, point `BACKUP_PATH` at a copy
of the old backup folder, then run the restore steps.

## Admin

**Backup & sign out › Open admin** asks for `ADMIN_PASSWORD` (set it in the stack's environment variables; Admin is off
without it). It stays open for an hour on that phone, or until **Leave admin**. Wrong admin passwords count towards
the same 15-minute lockout as the workshop password. Admin pages are in English and work best on a laptop or iPad,
but also fit the iPhone SE.

| Section | What it does |
|---|---|
| System | App version, number of bills/cars/photos/phones, database size, free disk space, last backup, settings |
| Backups | Back up now; check, download or restore any backup |
| Reports | Bills per month, all cars (visits, first/last visit), bills added per phone, bill list for dates. Each downloads as CSV for Excel |
| Phones | Every phone/browser that signed in, with bills added. Rename, or **sign out** a phone remotely (optionally also removing its passkeys, for a lost phone) |
| Passkeys | Add a passkey for the phone you're on; see and remove all passkeys |
| Deleted bills | View deleted bills with their photos and bring them back |

## Configuration reference

All settings go in `.env` (or Portainer's environment variables). See [.env.example](.env.example) for the full list with comments.

| Setting | Default | Purpose |
|---|---|---|
| `APP_PASSWORD` | (required) | Shared password: 8+ characters locally, 12+ in Docker |
| `ADMIN_PASSWORD` | (Admin off) | Password for the Admin pages: 12+ characters, different from `APP_PASSWORD` |
| `PUBLIC_URL` | (from each request) | Public HTTPS address, e.g. `https://bills.example.com`; passkeys are tied to it |
| `DB_PATH` / `PHOTOS_PATH` / `BACKUP_PATH` | `/Volume1/ShreeMotorsApp/db`, `…/photos`, `…/backups` | NAS folders for database, photos and backups (Docker) |
| `DATA_DIR` / `PHOTOS_DIR` / `BACKUP_DIR` | `./data`, `./data/photos`, `./data/backups` | Same, when running with Node directly |
| `PUID` / `PGID` | `1000` | NAS user and group that own the data folders (Docker) |
| `HOST_PORT` | `3200` | Port on the NAS (Docker) |
| `IMAGE_TAG` | `latest` | Image version to run (Docker) |
| `BACKUP_HOUR` | `2` | Hour (0–23, India time) for the nightly backup, or `off` |
| `BACKUP_KEEP` | `30` | Database backups to keep |
| `SESSION_DAYS` | `30` | Days a phone stays signed in |
| `DEFAULT_LANG` | `en` | `en` or `hi` |
| `MAX_PHOTO_MB` / `MAX_PHOTOS_PER_BILL` | `20` / `10` | Upload limits |

## Looking at the data (optional, home network only)

For everyday reports use **Admin › Reports**. For anything else:

[docker-compose.db-viewer.yml](docker-compose.db-viewer.yml) runs [sqlite-web](https://github.com/coleifer/sqlite-web),
a read-only database browser: see tables, run `SELECT` queries, export CSV. It cannot change anything.

1. Portainer: **Stacks → Add stack**, name it `shree-motors-db-viewer`, paste the file.
2. Environment variables: `VIEWER_PASSWORD` (its own password, 12+ characters), and the same `PUID` / `PGID` /
   `DB_PATH` as the app's stack if you changed them there.
3. Deploy, then open `http://<nas-ip>:3201` on the home network.

Don't add it to the Cloudflare tunnel. Stop the stack when you're not using it.

Main tables: `cars` (one row per car number), `bills` (one per bill; `car_id` → `cars`), `photos` (pages of a bill,
files under the photos folder), `devices` (phones and browsers that have signed in), `passkeys` (one per phone that signs in with a passkey; `device_id` → `devices`). Deleted bills stay in `bills` with
`deleted_at` set. Example:

```sql
SELECT c.reg_no, COUNT(*) AS bills, MAX(COALESCE(b.bill_date, b.upload_date)) AS last_visit
FROM bills b JOIN cars c ON c.id = b.car_id
WHERE b.deleted_at IS NULL
GROUP BY c.id ORDER BY last_visit DESC;
```

## Development

```sh
npm test               # server tests (no browser needed)
npm run test:e2e       # browser tests at iPhone SE size (needs Google Chrome)
npm run screenshots    # regenerate docs/screenshots (needs Google Chrome)
npm run icons          # redraw the PNG app icons from public/icon.svg (needs Google Chrome)
```

Code layout: `src/` server (Express, built-in SQLite), `public/` browser scripts and styles, `test/` server tests,
`e2e/` browser tests, `scripts/` tools.

Database changes go in `MIGRATIONS` in [src/db.js](src/db.js): add a new step at the end, never edit one that has
shipped. `PRAGMA user_version` records how many steps a database has had.

## Not yet built

- Bulk import of old bills with automatic number reading (OCR). Handwritten numbers need a handwriting-capable engine;
  the app will suggest a number for a person to confirm. The database already has a `source` column for imported bills.
- Separate staff logins and a full change history (bills already record which phone added, changed or deleted them).
