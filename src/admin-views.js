// Admin pages (English only; used by the workshop owner, usually on a bigger screen).
import { html, raw, icon } from './html.js';
import { formatReg } from './reg.js';
import { fmtDate, fmtTaken } from './views.js';
import { passkeyStrings } from './i18n.js';
import { localTime } from './reports.js';

const TABS = [
  ['system', '/admin', 'System'],
  ['backups', '/admin/backups', 'Backups'],
  ['reports', '/admin/reports', 'Reports'],
  ['devices', '/admin/devices', 'Phones'],
  ['passkeys', '/admin/passkeys', 'Passkeys'],
  ['deleted', '/admin/deleted', 'Deleted bills'],
];

export function fmtBytes(n) {
  if (n == null) return '—';
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  return `${Math.ceil(n / 1e3)} KB`;
}

const jsonData = (id, data) =>
  raw(`<script id="${id}" type="application/json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`);

export function createAdminViews({ views, timeZone }) {
  const when = (iso) => (iso ? localTime(iso, timeZone) : '—');
  const day = (iso) => fmtDate(iso, timeZone);

  // ctx keeps t/lang/path for the shared layout; app-wide msg/error are not used here (notice is).
  function page(ctx, { tab, title, body, notice, scripts = [] }) {
    return views.layout({ ...ctx, msg: null, error: null }, {
      title: 'Admin',
      back: tab === 'system' ? '/backup' : '/admin',
      bodyClass: 'admin-page',
      scripts,
      body: html`<nav class="admin-nav" aria-label="Admin sections">${TABS.map(([key, href, label]) =>
        html`<a href="${href}"${key === tab ? raw(' aria-current="page"') : ''}>${label}</a>`)}</nav>
${notice ? html`<p class="notice ${notice.ok ? 'ok' : 'err'}" role="${notice.ok ? 'status' : 'alert'}">${notice.text}</p>` : ''}
<h1>${title}</h1>
${body}
<form method="post" action="/admin/logout" class="admin-leave"><button type="submit" class="btn secondary small">Leave admin</button></form>`,
    });
  }

  const table = (columns, rows, { empty = 'Nothing here yet.' } = {}) => (rows.length
    ? html`<div class="table-wrap"><table class="data">
<thead><tr>${columns.map(([, label]) => html`<th scope="col">${label}</th>`)}</tr></thead>
<tbody>${rows.map((r) => html`<tr>${columns.map(([key]) => html`<td>${r[key]}</td>`)}</tr>`)}</tbody>
</table></div>`
    : html`<p class="muted">${empty}</p>`);

  const confirmPage = (ctx, { tab, title, lead, details = '', action, button, cancel, extra = '' }) => page(ctx, {
    tab,
    title,
    body: html`${details}<p class="lead">${lead}</p>
<form method="post" action="${action}" class="stack">
  ${extra}
  <button type="submit" class="btn danger">${button}</button>
  <a class="btn secondary" href="${cancel}">Cancel</a>
</form>`,
  });

  return {
    login(ctx, { configured, error }) {
      return views.layout({ ...ctx, msg: null, error: null }, {
        title: 'Admin',
        back: '/backup',
        bodyClass: 'admin-page',
        body: configured
          ? html`<h1>Admin</h1>
<p>Backups, restore, reports, phones and passkeys. Enter the admin password.</p>
${error ? html`<p class="notice err" role="alert">${error}</p>` : ''}
<form method="post" action="/admin/login" class="stack">
  <input id="admin-username" name="username" type="text" autocomplete="username" value="Shree Motors admin" hidden>
  <div class="field">
    <label for="admin-password">Admin password</label>
    <input id="admin-password" name="password" type="password" autocomplete="current-password" required autofocus enterkeyhint="go">
  </div>
  <button type="submit" class="btn primary">Open admin</button>
</form>
<p class="help">You stay in admin for an hour on this phone, or until you tap Leave admin.</p>`
          : html`<h1>Admin is switched off</h1>
<p>Set <code>ADMIN_PASSWORD</code> (12+ characters, different from the workshop password) in the app's settings
(Portainer: the stack's environment variables) and restart the app.</p>`,
      });
    },

    system(ctx, { info, notice }) {
      const { counts, db, disks, lastBackup, backupHour, settings } = info;
      const kv = (rows) => html`<dl class="kv">${rows.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>`;
      return page(ctx, {
        tab: 'system',
        title: 'System',
        notice,
        body: html`<section class="card section">
  <h2>App</h2>
  ${kv([['Version', info.version], ['Database schema', String(info.schema)], ['Node.js', info.node],
    ['Running since', when(info.startedAt)]])}
</section>
<section class="card section">
  <h2>Data</h2>
  ${kv([['Bills', `${counts.bills} (+ ${counts.deleted_bills} deleted)`], ['Cars', String(counts.cars)],
    ['Photos', `${counts.photos} pages, ${fmtBytes(counts.photo_bytes)}`], ['Phones', String(counts.devices)],
    ['Passkeys', String(counts.passkeys)], ['Database file', fmtBytes(db.bytes)]])}
</section>
<section class="card section">
  <h2>Backups</h2>
  ${kv([['Last backup', lastBackup ? `${fmtTaken(lastBackup.takenAt)} (${lastBackup.kind})` : 'None yet'],
    ['Automatic backup', backupHour === null ? 'Off' : `Every night at ${String(backupHour).padStart(2, '0')}:00`],
    ['Database copies kept', String(settings.backupKeep)]])}
  <a class="btn secondary" href="/admin/backups">Manage backups</a>
</section>
<section class="card section">
  <h2>Disk space</h2>
  ${table([['name', 'Folder'], ['free', 'Free'], ['size', 'Disk size'], ['path', 'Path']], disks.map((d) => ({
    name: d.name, path: d.path, free: d.error ? d.error : fmtBytes(d.free), size: d.error ? '' : fmtBytes(d.size),
  })))}
</section>
<section class="card section">
  <h2>Settings</h2>
  ${kv([['Public address', settings.publicUrl || 'Not set (taken from each visit)'], ['Time zone', settings.timeZone],
    ['Phones stay signed in', `${settings.sessionDays} days`], ['Largest photo', `${settings.maxPhotoMb} MB`],
    ['Pages per bill', String(settings.maxPhotosPerBill)]])}
</section>`,
      });
    },

    backups(ctx, { backups, running, notice }) {
      return page(ctx, {
        tab: 'backups',
        title: 'Backups',
        notice,
        body: html`<section class="card section">
  <p>Each backup is a full copy of the database. Photos are copied once into the backup folder and kept.</p>
  ${running ? html`<p class="notice" role="status">A backup is running now.</p>` : ''}
  <form method="post" action="/admin/backups" class="stack"><button type="submit" class="btn primary">${icon('backup')}<span>Back up now</span></button></form>
</section>
<section class="card section">
  <h2>All backups (${backups.length})</h2>
  ${backups.length ? html`<ul class="backup-rows">${backups.map((b) => html`<li>
  <div class="device-head"><strong>${fmtTaken(b.takenAt)}</strong> <span class="badge">${b.kind}</span> <span class="muted">${fmtBytes(b.size)}</span></div>
  <div class="row-actions">
    <form method="post" action="/admin/backups/${b.name}/verify"><button type="submit" class="btn secondary small">Check</button></form>
    <a class="btn secondary small" href="/admin/backups/${b.name}/download" download>Download</a>
    <a class="btn danger-outline small" href="/admin/backups/${b.name}/restore">Restore</a>
  </div>
</li>`)}</ul>` : html`<p class="muted">No backups yet.</p>`}
  <p class="help">Download saves the database copy only; photos stay in the backup folder on the NAS.</p>
</section>`,
      });
    },

    verifyResult(ctx, { result }) {
      const missing = result.missingPhotos;
      return page(ctx, {
        tab: 'backups',
        title: 'Backup check',
        notice: missing.length
          ? { ok: false, text: `${result.name}: ${missing.length} photo files are missing from the backup folder.` }
          : { ok: true, text: `${result.name} is complete: it opens fine and all its photos are in the backup folder.` },
        body: html`<p>${result.bills} bills in this backup.</p>
${missing.length ? html`<h2>Missing photos</h2><ul class="mono-list">${missing.slice(0, 50).map((m) => html`<li>${m}</li>`)}</ul>
${missing.length > 50 ? html`<p class="muted">… and ${missing.length - 50} more.</p>` : ''}` : ''}
<a class="btn secondary" href="/admin/backups">Back to backups</a>`,
      });
    },

    restoreConfirm(ctx, { backup, error }) {
      return confirmPage(ctx, {
        tab: 'backups',
        title: 'Restore this backup?',
        details: html`<dl class="kv"><dt>Backup</dt><dd>${fmtTaken(backup.takenAt)} (${backup.kind})</dd><dt>File</dt><dd class="mono">${backup.name}</dd></dl>
${error ? html`<p class="notice err" role="alert">${error}</p>` : ''}`,
        lead: 'Everything added or changed after this backup will be replaced. The current database is saved first '
          + 'as a "before-restore" backup, so this can be undone. Phones may need to sign in again.',
        action: `/admin/backups/${backup.name}/restore`,
        button: 'Restore now',
        cancel: '/admin/backups',
        extra: html`<div class="field">
  <label for="confirm">Type RESTORE to confirm</label>
  <input id="confirm" name="confirm" autocomplete="off" autocapitalize="characters" required>
</div>`,
      });
    },

    reports(ctx, { reports }) {
      return page(ctx, {
        tab: 'reports',
        title: 'Reports',
        body: html`<div class="list">${reports.map((r) => html`<a class="card admin-link" href="/admin/reports/${r.id}">
  <span><strong>${r.title}</strong><span class="muted">${r.description}</span></span>${icon('chevron', 'icon chev')}
</a>`)}</div>`,
      });
    },

    report(ctx, { report, params, rows, limit }) {
      const query = new URLSearchParams(params).toString();
      const shown = rows.slice(0, limit);
      return page(ctx, {
        tab: 'reports',
        title: report.title,
        body: html`<p>${report.description}</p>
${report.params ? html`<form method="get" action="/admin/reports/${report.id}" class="report-params">
  ${report.params.map(([key, label]) => html`<div class="field"><label for="p-${key}">${label}</label>
  <input id="p-${key}" name="${key}" type="date" value="${params[key]}" required></div>`)}
  <button type="submit" class="btn secondary">Show</button>
</form>` : ''}
<p><a class="btn primary" href="/admin/reports/${report.id}.csv${query ? `?${query}` : ''}" download>Download CSV (Excel)</a></p>
<p class="muted">${rows.length} rows${rows.length > limit ? `; showing the first ${limit}. The CSV has all of them.` : '.'}</p>
${table(report.columns, shown, { empty: 'No data for this report yet.' })}`,
      });
    },

    devices(ctx, { devices, current, notice }) {
      return page(ctx, {
        tab: 'devices',
        title: 'Phones',
        notice,
        body: html`<p>Every phone or browser that has signed in. Bills record which one added, changed or deleted them.</p>
<ul class="device-list">${devices.map((d) => html`<li class="card">
  <div class="device-head"><strong>${d.label}</strong>${d.id === current ? html` <span class="badge">This phone</span>` : ''}
  ${d.signed_out_at ? html` <span class="badge muted-badge">Signed out ${when(d.signed_out_at)}</span>` : ''}</div>
  <p class="muted">First seen ${when(d.created_at)} · last seen ${when(d.last_seen_at)} · ${d.bills_added} bills added · ${d.passkey_count} passkeys</p>
  ${d.user_agent ? html`<p class="ua">${d.user_agent}</p>` : ''}
  <form method="post" action="/admin/devices/${d.id}/rename" class="inline-form">
    <label class="visually-hidden" for="name-${d.id}">Name for ${d.label}</label>
    <input id="name-${d.id}" name="label" value="${d.label}" maxlength="40" required>
    <button type="submit" class="btn secondary small">Rename</button>
  </form>
  <a class="btn danger-outline small" href="/admin/devices/${d.id}/signout">Sign out this phone</a>
</li>`)}</ul>
${devices.length ? '' : html`<p class="muted">No phones yet.</p>`}`,
      });
    },

    signOutDevice(ctx, { device, isCurrent }) {
      return confirmPage(ctx, {
        tab: 'devices',
        title: `Sign out "${device.label}"?`,
        lead: isCurrent
          ? 'This is the phone you are using: you will be signed out right away.'
          : 'It will have to sign in again with the workshop password (or its passkey, unless you remove it below).',
        action: `/admin/devices/${device.id}/signout`,
        button: 'Sign out',
        cancel: '/admin/devices',
        extra: html`<label class="check"><input type="checkbox" name="remove_passkeys" value="1" checked> Also remove its passkeys (for a lost or stolen phone)</label>`,
      });
    },

    passkeys(ctx, { passkeys, current, notice }) {
      const { t } = ctx;
      return page(ctx, {
        tab: 'passkeys',
        title: 'Passkeys',
        notice,
        scripts: ['passkey.js'],
        body: html`<section class="card section">
  <h2>${icon('key')}<span>Add a passkey for this phone</span></h2>
  <p>Do this on the phone itself. Afterwards it signs in with fingerprint or Face ID instead of the password.</p>
  <p id="passkey-unsupported" class="notice">${t('passkeyUnsupported')}</p>
  <form id="passkey-add" class="stack" hidden>
    <div class="field">
      <label for="passkey-label">Phone name</label>
      <input id="passkey-label" name="label" maxlength="40" autocomplete="off" placeholder="e.g. Papa's iPhone" enterkeyhint="go">
    </div>
    <p id="passkey-error" class="notice err" role="alert" hidden></p>
    <button type="submit" id="passkey-add-btn" class="btn primary">${icon('key')}<span>${t('addPasskey')}</span></button>
  </form>
</section>
<section class="card section">
  <h2>All passkeys (${passkeys.length})</h2>
  ${passkeys.length ? html`<ul class="passkey-list">${passkeys.map((p) => html`<li>
    <div class="passkey-info">
      <strong>${p.label}</strong>${p.id === current ? html` <span class="badge">This phone</span>` : ''}
      <span class="muted">Added ${day(p.created_at)}${p.device_label ? ` on ${p.device_label}` : ''} · ${p.last_used_at ? `last used ${day(p.last_used_at)}` : 'not used yet'}</span>
    </div>
    <a class="btn danger-outline small" href="/admin/passkeys/${p.id}/remove" aria-label="Remove ${p.label}">Remove</a>
  </li>`)}</ul>` : html`<p class="muted">No passkeys yet.</p>`}
</section>
${jsonData('passkey-i18n', passkeyStrings(t))}`,
      });
    },

    removePasskey(ctx, { passkey, isCurrent }) {
      return confirmPage(ctx, {
        tab: 'passkeys',
        title: `Remove "${passkey.label}"?`,
        lead: isCurrent
          ? 'This phone signed in with this passkey, so it will be signed out right away.'
          : 'That phone is signed out right away and has to use the workshop password until it gets a new passkey.',
        action: `/admin/passkeys/${passkey.id}/remove`,
        button: 'Remove passkey',
        cancel: '/admin/passkeys',
      });
    },

    deleted(ctx, { bills, notice }) {
      return page(ctx, {
        tab: 'deleted',
        title: 'Deleted bills',
        notice,
        body: html`<p>Deleted bills are hidden from everyone but kept here with their photos, and can be brought back.</p>
${bills.length ? html`<div class="list">${bills.map((b) => html`<a class="card bill-card" href="/admin/deleted/${b.id}">
  ${b.first_photo_id ? html`<img src="/admin/photos/${b.first_photo_id}/thumb" alt="" loading="lazy" decoding="async">` : html`<span class="no-img"></span>`}
  <span class="bill-info">
    <strong class="reg">${formatReg(b.reg_no)}</strong>
    <span class="muted">${day(b.bill_date || b.upload_date)} · ${b.photo_count} pages</span>
    <span class="muted">Deleted ${when(b.deleted_at)}${b.deleted_by_label ? ` by ${b.deleted_by_label}` : ''}</span>
  </span>
  ${icon('chevron', 'icon chev')}
</a>`)}</div>` : html`<p class="muted">No deleted bills.</p>`}`,
      });
    },

    deletedBill(ctx, { bill }) {
      return page(ctx, {
        tab: 'deleted',
        title: `Deleted bill: ${formatReg(bill.reg_no)}`,
        body: html`<p class="sub">${bill.bill_date ? 'Bill date' : 'Uploaded'} ${day(bill.bill_date || bill.upload_date)} · ${bill.photos.length} pages · deleted ${when(bill.deleted_at)}</p>
<form method="post" action="/admin/deleted/${bill.id}/undelete" class="stack">
  <button type="submit" class="btn primary">Bring this bill back</button>
</form>
<div class="photos">${bill.photos.map((p) => html`<figure class="card"><a href="/admin/photos/${p.id}"><img src="/admin/photos/${p.id}" alt="Page ${p.position}" loading="lazy" decoding="async"></a>
<figcaption>Page ${p.position}</figcaption></figure>`)}</div>`,
      });
    },
  };
}
