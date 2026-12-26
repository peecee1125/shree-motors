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
  so old phones don't run out of memory and uploads are quick on mobile data.
- **Nothing is lost by accident:** the car number, date and photos are kept on the phone until the bill is saved,
  so going Back, switching language or closing Safari doesn't lose them.
- **Works with a weak signal:** if there's no internet when **Save** is pressed (or the upload stalls), the bill is
  kept on the phone and uploads by itself when the connection is back. A yellow note shows how many are waiting.
- **Home Screen app:** add it from Safari (Share › Add to Home Screen) for a full-screen app with its own icon.
- After 10 wrong passwords an address is blocked for 15 minutes (100 wrong passwords from anywhere blocks all sign-ins for 15 minutes).
- Bills are dated by the bill date if entered, otherwise the upload date in India time.

## Run it on a computer (for testing)

Needs Node.js 22.13 or newer.

```sh
npm install
cp .env.example .env     # then set APP_PASSWORD (8+ characters is enough for testing)
npm run dev
```

Open <http://localhost:3000>, or `http://<this-computer's-ip>:3000` from a phone on the same Wi‑Fi.
Data is kept in `./data` unless `DATA_DIR`, `PHOTOS_DIR` or `BACKUP_DIR` are set.

## Install on a TerraMaster NAS (Docker)

These steps work on TerraMaster models running TOS 5 or TOS 6, Intel or ARM. The app image is built on the NAS itself.

### 1. Prepare the NAS

1. In **App Center**, install **Docker Manager** (called Docker Engine on some TOS versions).
2. In **Control Panel**, enable **SSH** (under the Terminal / SSH settings). You'll use it for the commands below.
3. Decide where the three kinds of data go. They can be on different volumes. Keeping backups on a different disk than the
   photos protects you if one disk fails.

   | What | Example NAS folder | Setting in `.env` |
   |---|---|---|
   | Database (small) | `/Volume1/docker/shree-motors/db` | `DB_PATH` |
   | Bill photos (grows ~0.5 MB per page) | `/Volume1/docker/shree-motors/photos` | `PHOTOS_PATH` |
   | Backups | `/Volume2/backups/shree-motors` | `BACKUP_PATH` |

### 2. Copy the app to the NAS

Connect with SSH (`ssh admin@<nas-ip>`), then either:

```sh
# with git
cd /Volume1/docker
git clone https://github.com/peecee1125/shree-motors.git
cd shree-motors
```

or download the ZIP from GitHub (**Code → Download ZIP**), upload it with TOS **File Manager** to
`/Volume1/docker/`, unzip it there, and `cd` into the folder.

### 3. Configure

```sh
cp .env.example .env
vi .env          # or edit it from File Manager
```

Set at least:

- `APP_PASSWORD`: 12+ characters (required in Docker).
- `DB_PATH`, `PHOTOS_PATH`, `BACKUP_PATH`: the NAS folders from step 1.
- `PUID` / `PGID`: the NAS user that should own the files. Run `id` over SSH and use its `uid` and `gid`.

Create the folders and give that user access:

```sh
source .env
sudo mkdir -p "$DB_PATH" "$PHOTOS_PATH" "$BACKUP_PATH"
sudo chown -R "$PUID:$PGID" "$DB_PATH" "$PHOTOS_PATH" "$BACKUP_PATH"
```

### 4. Start

```sh
sudo docker compose up -d --build
sudo docker compose logs -f shree-motors     # Ctrl+C to stop watching
```

The log shows the three folders in use. Open `http://<nas-ip>:3000` (or your `HOST_PORT`) from a phone on the
same network to check it works. If your TOS version uses Docker Manager **Projects** instead of SSH, create a project
from this folder; it uses the same `docker-compose.yml` and `.env`.

### 5. Public URL with Cloudflare Tunnel

1. In Cloudflare **Zero Trust → Networks → Tunnels**, create a tunnel and copy its token.
2. Add a public hostname (e.g. `bills.example.com`) with service `http://shree-motors:3000`.
3. Put the token in `.env` as `CLOUDFLARE_TUNNEL_TOKEN=...`, then:

   ```sh
   sudo docker compose --profile tunnel up -d
   ```

If you already run `cloudflared` elsewhere on the NAS, skip the token and point the hostname at `http://<nas-ip>:3000` instead.

### 6. On the iPhones

Open the public URL in Safari, sign in, then **Share → Add to Home Screen**. It then opens full-screen like an app.

### Updating the app

```sh
cd /Volume1/docker/shree-motors
git pull                      # or upload the new ZIP over the old files (keep your .env)
sudo docker compose up -d --build
```

Bills and photos are in the NAS folders, not in the container, so updates don't touch them.

## Backup and restore

### What gets backed up

The backup folder (`BACKUP_PATH`, or `BACKUP_DIR` outside Docker) holds:

- `snapshots/shree-motors-YYYYMMDD-HHMMSS-<kind>.db`: a safe, complete copy of the database, taken while the app is running.
- `photos/`: a copy of every bill photo. Photos never change, so each backup only copies new ones.

Backups are taken **automatically every night** at `BACKUP_HOUR` (default 2 am India time), and whenever someone taps
**Back up now** on the Backup page. The newest `BACKUP_KEEP` (default 30) database copies are kept. Photo copies are never removed.

For protection against fire or theft, also copy the backup folder off the NAS: for example with TerraMaster's backup
app to a USB disk or cloud storage.

### Commands

On the NAS:

```sh
cd /Volume1/docker/shree-motors

# list backups
sudo docker compose exec shree-motors node src/backup.js list

# make a backup now
sudo docker compose exec shree-motors node src/backup.js create

# check a backup is complete and readable ("latest" or a name from the list)
sudo docker compose exec shree-motors node src/backup.js verify latest
```

Running locally with Node, use `npm run backup -- list` (or `create`, `verify`, `restore`).

### Restore

The app must be stopped while restoring:

```sh
sudo docker compose stop shree-motors
sudo docker compose run --rm shree-motors node src/backup.js restore latest
#   or a specific one:  ... restore shree-motors-20261226-020000-auto.db
sudo docker compose start shree-motors
```

Restore:

1. checks the backup is readable,
2. saves the current database as a `before-restore` backup (so a restore can be undone by restoring that one),
3. copies back any photos missing from `PHOTOS_PATH`,
4. replaces the database.

If the app is still running, restore refuses to run.

**Moving to a new NAS or disk:** install as above with an empty `DB_PATH` and `PHOTOS_PATH`, point `BACKUP_PATH` at a copy
of the old backup folder, then run the restore steps.

## Configuration reference

All settings go in `.env`. See [.env.example](.env.example) for the full list with comments.

| Setting | Default | Purpose |
|---|---|---|
| `APP_PASSWORD` | (required) | Shared password: 8+ characters locally, 12+ in Docker |
| `DB_PATH` / `PHOTOS_PATH` / `BACKUP_PATH` | (required in Docker) | NAS folders for database, photos and backups |
| `DATA_DIR` / `PHOTOS_DIR` / `BACKUP_DIR` | `./data`, `./data/photos`, `./data/backups` | Same, when running with Node directly |
| `PUID` / `PGID` | `1000` | NAS user and group the container runs as |
| `HOST_PORT` | `3000` | Port on the NAS |
| `BACKUP_HOUR` | `2` | Hour (0–23, India time) for the nightly backup, or `off` |
| `BACKUP_KEEP` | `30` | Database backups to keep |
| `SESSION_DAYS` | `30` | Days a phone stays signed in |
| `DEFAULT_LANG` | `en` | `en` or `hi` |
| `MAX_PHOTO_MB` / `MAX_PHOTOS_PER_BILL` | `20` / `10` | Upload limits |

## Development

```sh
npm test               # server tests (no browser needed)
npm run test:e2e       # browser tests at iPhone SE size (needs Google Chrome)
npm run screenshots    # regenerate docs/screenshots (needs Google Chrome)
npm run icons          # redraw the PNG app icons from public/icon.svg (needs Google Chrome)
```

Code layout: `src/` server (Express, built-in SQLite), `public/` browser scripts and styles, `test/` server tests,
`e2e/` browser tests, `scripts/` tools.

## Not yet built

- Bulk import of old bills with automatic number reading (OCR). Handwritten numbers need a handwriting-capable engine;
  the app will suggest a number for a person to confirm. The database already has a `source` column for imported bills.
- Separate staff logins and a change history.
