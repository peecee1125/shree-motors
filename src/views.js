import { formatReg, isValidReg, REG_RULES } from './reg.js';
import { clientStrings, commonStrings, passkeyStrings } from './i18n.js';
import { html, raw, icon } from './html.js';

export { esc } from './html.js';

// Indian style dd/mm/yyyy, from "YYYY-MM-DD" or a full timestamp.
export function fmtDate(isoDate, timeZone) {
  if (!isoDate) return '';
  if (isoDate.length === 10) return isoDate.split('-').reverse().join('/');
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone })
    .format(new Date(isoDate));
}

// "2026-12-27 02:06" (already workshop time) -> "27/12/2026, 2:06 am"
function fmtTaken(takenAt) {
  const [d, time] = takenAt.split(' ');
  const [h, m] = time.split(':').map(Number);
  return `${fmtDate(d, 'UTC')}, ${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

// JSON for <script type="application/json">, safe against "</script>".
const jsonData = (id, data) =>
  raw(`<script id="${id}" type="application/json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`);

export function createViews({ timeZone }) {
  const dateOf = (bill) => fmtDate(bill.bill_date || bill.upload_date || bill.created_at, timeZone);

  /**
   * nav: which bottom tab is current ('home' | 'add' | 'search'), or null to hide the bottom bar.
   * heading: big title inside the page (the short `title` is shown in the top bar).
   */
  function layout(ctx, { title, heading, body, back, nav = null, bare = false, bodyClass = '', scripts = [], brand = true }) {
    const { t, lang, path, msg, error } = ctx;
    const tab = (key, href, ic, label) =>
      html`<a href="${href}"${nav === key ? raw(' aria-current="page"') : ''}>${icon(ic)}<span>${label}</span></a>`;
    const classes = [bodyClass, nav ? 'has-nav' : ''].filter(Boolean).join(' ');
    return String(html`<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#ffffff">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="${t('appName')}">
<link rel="icon" href="/static/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/static/icon-180.png">
<link rel="manifest" href="/static/manifest.json">
<link rel="stylesheet" href="/static/styles.css">
<title>${title ? `${title} · ${t('appName')}` : t('appName')}</title>
</head>
<body${classes ? html` class="${classes}"` : ''}>
${bare ? body : html`<header class="top">
  ${back
    ? html`<a class="top-back" href="${back}">${icon('back')}<span>${t('back')}</span></a>`
    : html`<span class="brand">${brand ? t('appName') : ''}</span>`}
  ${back && title ? html`<span class="top-title">${title}</span>` : ''}
  <a class="top-lang" href="/lang/${lang === 'hi' ? 'en' : 'hi'}?next=${encodeURIComponent(path)}" lang="${lang === 'hi' ? 'en' : 'hi'}">${t('otherLang')}</a>
</header>
<main>
<div id="outbox" class="notice outbox" role="status" hidden></div>
${msg ? html`<p class="notice ok" role="status">${t(`msg_${msg}`)}</p>` : ''}
${error ? html`<p class="notice err" role="alert">${t(`err_${error}`)}</p>` : ''}
${heading ? html`<h1>${heading}</h1>` : ''}
${body}
</main>
${nav ? html`<nav class="bottom" aria-label="${t('menu')}">
  ${tab('home', '/', 'home', t('home'))}${tab('add', '/add', 'plus', t('addBill'))}${tab('search', '/search', 'search', t('findBills'))}
</nav>` : ''}`}
${jsonData('common-i18n', commonStrings(t))}
<script src="/static/store.js" defer></script>
<script src="/static/common.js" defer></script>
${scripts.map((s) => html`<script src="/static/${s}" defer></script>`)}
</body>
</html>`);
  }

  // showReg: false on a car's own page, where every card is the same car.
  function billCard(t, bill, { showReg = true } = {}) {
    const date = html`<span class="card-date">${icon('calendar')}<span>${dateOf(bill)}</span></span>`;
    return html`<a class="card bill-card" href="/bills/${bill.id}" aria-label="${formatReg(bill.reg_no)}, ${bill.bill_date ? t('billDate') : t('uploadedOn')} ${dateOf(bill)}">
  ${bill.first_photo_id ? html`<img src="/photos/${bill.first_photo_id}/thumb" alt="" loading="lazy" decoding="async">` : html`<span class="no-img"></span>`}
  <span class="bill-info">
    ${showReg ? html`<strong class="reg">${formatReg(bill.reg_no)}</strong>${date}` : html`<strong class="reg">${dateOf(bill)}</strong>`}
    <span class="muted">${t('pagesCount', { n: bill.photo_count })}${bill.bill_date ? '' : ` · ${t('uploadedOn').toLowerCase()}`}</span>
  </span>
  ${icon('chevron', 'icon chev')}
</a>`;
  }

  const regInput = (t, { id, name = id, value, autofocus = false, enter = 'done', placeholder = '', describedBy = '' }) =>
    html`<input id="${id}" name="${name}" value="${value}" required autocomplete="off" autocapitalize="characters"
    autocorrect="off" spellcheck="false" maxlength="16" class="reg-input" enterkeyhint="${enter}"${placeholder ? html` placeholder="${placeholder}"` : ''}${describedBy ? html` aria-describedby="${describedBy}"` : ''}${autofocus ? raw(' autofocus') : ''}>`;

  return {
    login(ctx) {
      const { t } = ctx;
      return layout(ctx, {
        bodyClass: 'login-page',
        brand: false,
        scripts: ['passkey.js', 'login.js'],
        body: html`<div class="stack card login-card">
  <div class="login-brand"><img class="brand-mark" src="/static/icon.svg" alt=""><h1>${t('appName')}</h1></div>
  <div id="passkey-box" class="stack" hidden>
    <button type="button" id="passkey-btn" class="btn primary">${icon('key')}<span>${t('passkeySignIn')}</span></button>
    <p class="help center">${t('passkeySignInSub')}</p>
  </div>
  <p id="passkey-error" class="notice err" role="alert" hidden></p>
  <p id="passkey-or" class="divider" hidden><span>${t('orPassword')}</span></p>
  <form method="post" action="/login" class="stack">
  <input id="username" name="username" type="text" autocomplete="username" value="${t('appName')}" hidden>
  <div class="field">
    <label for="password">${t('password')}</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required enterkeyhint="go">
  </div>
  <label class="check"><input type="checkbox" id="show-password"> ${t('showPassword')}</label>
  <button type="submit" id="password-submit" class="btn primary">${t('signIn')}</button>
  </form>
  <button type="button" id="passkey-alt" class="btn secondary" hidden>${icon('key')}<span>${t('passkeySignIn')}</span></button>
</div>
${jsonData('passkey-i18n', passkeyStrings(t))}`,
      });
    },

    home(ctx) {
      const { t } = ctx;
      return layout(ctx, {
        bodyClass: 'home-page',
        body: html`<p class="home-hello">${t('homeHello')}</p>
<div class="home-actions">
  <a class="action action-primary" href="/add">
    <span class="action-icon">${icon('camera')}</span>
    <span class="action-text"><strong>${t('addBill')}</strong><span>${t('addBillSub')}</span></span>
  </a>
  <a class="action" href="/search">
    <span class="action-icon">${icon('search')}</span>
    <span class="action-text"><strong>${t('findBills')}</strong><span>${t('findBillsSub')}</span></span>
  </a>
</div>
<a class="home-link" href="/backup">${icon('backup')}<span>${t('backupAndAccount')}</span>${icon('chevron', 'icon chev')}</a>`,
      });
    },

    addBill(ctx, { reg = '', billDate = '', today, maxPhotos }) {
      const { t } = ctx;
      return layout(ctx, {
        title: t('addBill'),
        back: '/',
        bodyClass: 'add-page',
        scripts: ['add.js'],
        body: html`<p id="draft-note" class="notice" role="status" hidden></p>
<form id="add-form" method="post" action="/bills" enctype="multipart/form-data" class="stack" novalidate>
  <div class="field">
    <label for="reg">${t('carNumber')}</label>
    ${regInput(t, { id: 'reg', value: reg, placeholder: t('carNumberHint') })}
  </div>

  <div class="field">
    <p id="photos-label" class="label">${t('billPhotos')}</p>
    <div id="previews" class="previews"></div>
    <div class="photo-btns" role="group" aria-labelledby="photos-label">
      <label class="btn secondary file-btn" for="camera-input">${icon('camera')}<span id="camera-text">${t('takePhoto')}</span></label>
      <input id="camera-input" type="file" accept="image/*" capture="environment" class="visually-hidden">
      <label class="btn secondary file-btn" for="photo-input">${icon('gallery')}<span>${t('chooseGallery')}</span></label>
      <input id="photo-input" type="file" accept="image/*" multiple class="visually-hidden">
    </div>
  </div>

  <div class="field">
    <label for="bill_date">${t('billDateEmptyToday')}</label>
    <div class="date-field">
      <span id="bill_date_text" class="date-text${billDate ? '' : ' empty'}">${billDate ? fmtDate(billDate) : t('datePlaceholder')}</span>
      ${icon('calendar', 'icon date-icon')}
      <input id="bill_date" name="bill_date" type="date" class="date-native" value="${billDate}" max="${today}">
      <button id="date-clear" type="button" class="date-clear" aria-label="${t('clearDate')}"${billDate ? '' : raw(' hidden')}>${icon('close')}</button>
    </div>
  </div>

  <p id="form-error" class="notice err" role="alert" hidden></p>
  <div id="dup-box" class="confirm-box" role="alertdialog" aria-labelledby="dup-q" aria-describedby="dup-e" hidden>
    <p id="dup-q" class="lead">${t('dupQuestion')}</p>
    <p id="dup-e">${t('dupExplain')}</p>
    <div class="stack">
      <button id="dup-yes" type="button" class="btn primary">${t('saveAnyway')}</button>
      <button id="dup-no" type="button" class="btn secondary">${t('cancel')}</button>
    </div>
  </div>
  <button id="save-btn" type="submit" class="btn primary">${t('saveBill')}</button>
  <div id="progress" class="progress" role="progressbar" aria-label="${t('saving')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" hidden><div></div></div>
</form>
${jsonData('i18n', { ...clientStrings(t), maxPhotos, today, regRules: REG_RULES.map((r) => r.source) })}`,
      });
    },

    search(ctx, { q, cars, recent }) {
      const { t } = ctx;
      let results = '';
      if (cars?.length) {
        results = html`<h2>${t('carsFound')}</h2><div class="list">${cars.map((c) => html`<a class="card car-row" href="/cars/${encodeURIComponent(c.reg_no)}">
  <span class="bill-info">
    <strong class="reg">${formatReg(c.reg_no)}</strong>
    <span>${t('billsCount', { n: c.bill_count })} · ${t('lastBill', { d: fmtDate(c.last_date, timeZone) })}</span>
  </span>
  ${icon('chevron', 'icon chev')}
</a>`)}</div>`;
      } else if (cars) {
        results = html`<p class="notice">${t('noResults', { q: formatReg(q) })}</p>
${isValidReg(q) ? html`<a class="btn secondary" href="/add?reg=${encodeURIComponent(q)}">${icon('plus')}<span>${t('addBillFor', { reg: formatReg(q) })}</span></a>` : ''}`;
      } else if (recent?.length) {
        results = html`<h2>${t('recentBills')}</h2><div class="list">${recent.map((b) => billCard(t, b))}</div>`;
      }
      return layout(ctx, {
        title: t('findBills'),
        back: '/',
        nav: 'search',
        body: html`<form method="get" action="/search" class="stack search-form" role="search">
  <div class="field">
    <label for="q">${t('searchLabel')}</label>
    <input id="q" name="q" type="search" value="${q}" autocomplete="off" autocapitalize="characters" autocorrect="off"
      spellcheck="false" maxlength="16" class="reg-input" enterkeyhint="search"${!q || ctx.error ? raw(' autofocus') : ''}>
  </div>
  <button type="submit" class="btn primary">${icon('search')}<span>${t('search')}</span></button>
</form>
${results}`,
      });
    },

    car(ctx, { reg, bills }) {
      const { t } = ctx;
      return layout(ctx, {
        title: t('carBills'),
        heading: formatReg(reg),
        back: '/search',
        nav: 'search',
        body: html`<p class="muted sub">${t('billsCount', { n: bills.length })}</p>
<div class="list">${bills.map((b) => billCard(t, b, { showReg: false }))}</div>
<a class="btn secondary" href="/add?reg=${encodeURIComponent(reg)}">${icon('plus')}<span>${t('addBillFor', { reg: formatReg(reg) })}</span></a>`,
      });
    },

    bill(ctx, { bill }) {
      const { t } = ctx;
      const dateLine = `${bill.bill_date ? t('billDate') : t('uploadedOn')}: ${dateOf(bill)}`;
      return layout(ctx, {
        title: t('bill'),
        heading: formatReg(bill.reg_no),
        back: `/cars/${encodeURIComponent(bill.reg_no)}`,
        nav: 'search',
        body: html`<p class="sub">${dateLine} · ${t('pagesCount', { n: bill.photos.length })}</p>
<p class="help">${t('tapToZoom')}</p>
<div class="photos">${bill.photos.map((p, i) => html`<figure class="card"><a href="/bills/${bill.id}/pages/${p.position}"><img src="/photos/${p.id}" alt="${t('pageN', { n: p.position })}"${i >= 2 ? raw(' loading="lazy"') : ''} decoding="async"></a>
<figcaption>${t('pageN', { n: p.position })}</figcaption></figure>`)}</div>
<div class="stack actions">
  <a class="btn secondary" href="/cars/${encodeURIComponent(bill.reg_no)}">${t('allBillsFor', { reg: formatReg(bill.reg_no) })}</a>
  <a class="btn secondary" href="/bills/${bill.id}/edit">${icon('edit')}<span>${t('changeNumber')}</span></a>
  <a class="btn danger-outline" href="/bills/${bill.id}/delete">${icon('trash')}<span>${t('deleteBill')}</span></a>
</div>`,
      });
    },

    editBill(ctx, { bill, reg }) {
      const { t } = ctx;
      return layout(ctx, {
        title: t('changeNumberShort'),
        back: `/bills/${bill.id}`,
        body: html`<form method="post" action="/bills/${bill.id}/edit" class="stack">
  <div class="field">
    <label for="reg">${t('newCarNumber')}</label>
    ${regInput(t, { id: 'reg', value: reg ?? bill.reg_no, autofocus: Boolean(ctx.error), describedBy: 'reg-hint' })}
    <p id="reg-hint" class="help">${t('carNumberHint')}</p>
  </div>
  <button type="submit" class="btn primary">${t('saveChange')}</button>
  <a class="btn secondary" href="/bills/${bill.id}">${t('cancel')}</a>
</form>`,
      });
    },

    deleteBill(ctx, { bill }) {
      const { t } = ctx;
      return layout(ctx, {
        title: t('deleteBill'),
        heading: t('deleteQuestion'),
        back: `/bills/${bill.id}`,
        body: html`${billCard(t, bill)}
<p class="lead">${t('deleteExplain')}</p>
<form method="post" action="/bills/${bill.id}/delete" class="stack">
  <button type="submit" class="btn danger">${t('yesDelete')}</button>
  <a class="btn secondary" href="/bills/${bill.id}">${t('cancel')}</a>
</form>`,
      });
    },

    viewer(ctx, { bill, photo }) {
      const { t } = ctx;
      const total = bill.photos.length;
      const n = photo.position;
      const pageUrl = (i) => `/bills/${bill.id}/pages/${i}`;
      const next = bill.photos.find((p) => p.position === n + 1);
      return layout(ctx, {
        title: formatReg(bill.reg_no),
        bare: true,
        bodyClass: 'viewer',
        scripts: ['viewer.js'],
        body: html`${next ? html`<link rel="prefetch" href="/photos/${next.id}" as="image">` : ''}
<header class="viewer-top">
  <span class="viewer-count">${t('pageOf', { n, total })}</span>
  <a id="viewer-close" class="viewer-btn" href="/bills/${bill.id}">${t('close')}</a>
</header>
<p class="viewer-help">${t('zoomHelp')}</p>
<div class="viewer-img"><img id="viewer-img" src="/photos/${photo.id}" alt="${t('pageN', { n })}"></div>
${total > 1 ? html`<nav class="viewer-nav" aria-label="${t('pages')}">
  ${n > 1 ? html`<a id="viewer-prev" class="viewer-btn" href="${pageUrl(n - 1)}">${t('prevPage')}</a>` : html`<span></span>`}
  ${n < total ? html`<a id="viewer-next" class="viewer-btn" href="${pageUrl(n + 1)}">${t('nextPage')}</a>` : html`<span></span>`}
</nav>` : ''}`,
      });
    },

    backup(ctx, { backups }) {
      const { t } = ctx;
      return layout(ctx, {
        title: t('backupAndAccount'),
        back: '/',
        body: html`<section class="card section">
  <h2>${icon('backup')}<span>${t('backup')}</span></h2>
  <p>${t('backupHelp')}</p>
  <form method="post" action="/backup" class="stack"><button type="submit" class="btn primary">${t('backupNow')}</button></form>
  <h3>${t('lastBackups')}</h3>
  ${backups.length
    ? html`<ul class="backup-list">${backups.map((b) => html`<li><strong>${fmtTaken(b.takenAt)}</strong> <span class="muted">· ${t(`backupKind_${b.kind}`)}</span></li>`)}</ul>`
    : html`<p class="muted">${t('noBackups')}</p>`}
  <p class="help">${t('restoreHelp')}</p>
</section>
<section class="card section">
  <h2>${icon('key')}<span>${t('passkeys')}</span></h2>
  <p>${t('passkeysHelp')}</p>
  <a class="btn secondary" href="/passkeys">${t('managePasskeys')}</a>
</section>
<section class="card section">
  <h2>${icon('logout')}<span>${t('signOut')}</span></h2>
  <p>${t('signOutHelp')}</p>
  <a class="btn secondary" href="/logout">${t('signOut')}</a>
</section>`,
      });
    },

    signOut(ctx) {
      const { t } = ctx;
      return layout(ctx, {
        title: t('signOut'),
        heading: t('signOutQuestion'),
        back: '/backup',
        body: html`<p class="lead">${t('signOutExplain')}</p>
<form method="post" action="/logout" class="stack">
  <button type="submit" class="btn danger">${t('yesSignOut')}</button>
  <a class="btn secondary" href="/">${t('cancel')}</a>
</form>`,
      });
    },

    passkeys(ctx, { passkeys, current }) {
      const { t } = ctx;
      const when = (ts) => fmtDate(ts, timeZone);
      return layout(ctx, {
        title: t('passkeys'),
        back: '/backup',
        scripts: ['passkey.js'],
        body: html`<section class="card section">
  <h2>${icon('key')}<span>${t('addPasskey')}</span></h2>
  <p>${t('passkeysHelp')}</p>
  <p id="passkey-unsupported" class="notice">${t('passkeyUnsupported')}</p>
  <form id="passkey-add" class="stack" hidden>
    <div class="field">
      <label for="passkey-label">${t('phoneName')}</label>
      <input id="passkey-label" name="label" maxlength="40" autocomplete="off" placeholder="${t('phoneNameHint')}" enterkeyhint="next">
    </div>
    <div class="field">
      <label for="passkey-password">${t('confirmPassword')}</label>
      <input id="passkey-password" name="password" type="password" autocomplete="current-password" required enterkeyhint="go">
    </div>
    <p id="passkey-error" class="notice err" role="alert" hidden></p>
    <button type="submit" id="passkey-add-btn" class="btn primary">${icon('key')}<span>${t('addPasskey')}</span></button>
  </form>
</section>
<section class="card section">
  <h2>${t('passkeyList')}</h2>
  ${passkeys.length
    ? html`<ul class="passkey-list">${passkeys.map((p) => html`<li>
    <div class="passkey-info">
      <strong>${p.label}</strong>${p.id === current ? html` <span class="badge">${t('thisPhone')}</span>` : ''}
      <span class="muted">${t('addedOn', { d: when(p.created_at) })} · ${p.last_used_at ? t('lastUsedOn', { d: when(p.last_used_at) }) : t('neverUsed')}</span>
    </div>
    <a class="btn danger-outline small" href="/passkeys/${p.id}/remove" aria-label="${t('remove')}: ${p.label}">${t('remove')}</a>
  </li>`)}</ul>`
    : html`<p class="muted">${t('noPasskeys')}</p>`}
</section>
${jsonData('passkey-i18n', passkeyStrings(t))}`,
      });
    },

    removePasskey(ctx, { passkey, isCurrent }) {
      const { t } = ctx;
      return layout(ctx, {
        title: t('passkeys'),
        heading: t('removePasskeyQuestion', { name: passkey.label }),
        back: '/passkeys',
        body: html`<p class="lead">${isCurrent ? t('removePasskeyThisPhone') : t('removePasskeyExplain')}</p>
<form method="post" action="/passkeys/${passkey.id}/remove" class="stack">
  <button type="submit" class="btn danger">${t('yesRemove')}</button>
  <a class="btn secondary" href="/passkeys">${t('cancel')}</a>
</form>`,
      });
    },

    notFound(ctx) {
      return layout(ctx, { title: ctx.t('notFound'), heading: ctx.t('notFound'), back: '/', body: '' });
    },
  };
}
