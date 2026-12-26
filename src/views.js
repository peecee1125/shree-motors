import { formatReg, isValidReg } from './reg.js';
import { clientStrings } from './i18n.js';

export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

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

export function createViews({ timeZone }) {
  const dateOf = (bill) => fmtDate(bill.bill_date || bill.upload_date || bill.created_at, timeZone);

  function layout(ctx, { title, body, back, showNav = true, bare = false, bodyClass = '', titleInHeader = false }) {
    const { t, lang, path, msg, error } = ctx;
    return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0b3d91">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Shree Motors">
<link rel="icon" href="/static/icon.svg">
<link rel="manifest" href="/static/manifest.json">
<link rel="stylesheet" href="/static/styles.css">
<title>${esc(title ? `${title} · ${t('appName')}` : t('appName'))}</title>
</head>
<body${bodyClass || (showNav && !bare) ? ` class="${[bodyClass, showNav && !bare ? 'has-nav' : ''].filter(Boolean).join(' ')}"` : ''}>
${bare ? body : `<header class="top">
  ${back ? `<a class="top-back" href="${esc(back)}">‹ ${esc(t('back'))}</a>` : `<span class="brand">${esc(t('appName'))}</span>`}
  ${titleInHeader && title ? `<h1 class="top-title">${esc(title)}</h1>` : ''}
  <a class="top-lang" href="/lang/${lang === 'hi' ? 'en' : 'hi'}?next=${encodeURIComponent(path)}">${esc(t('otherLang'))}</a>
</header>
<main>
${msg ? `<p class="notice ok" role="status">${esc(t(`msg_${msg}`))}</p>` : ''}
${error ? `<p class="notice err" role="alert">${esc(t(`err_${error}`))}</p>` : ''}
${title && !titleInHeader ? `<h1>${esc(title)}</h1>` : ''}
${body}
</main>
${showNav ? `<nav class="bottom"><a href="/">${esc(t('home'))}</a><a href="/add">${esc(t('addBill'))}</a><a href="/search">${esc(t('findBills'))}</a></nav>` : ''}`}
</body>
</html>`;
  }

  function billCard(t, bill) {
    const label = bill.bill_date ? t('billDate') : t('uploadedOn');
    return `<a class="bill-card" href="/bills/${bill.id}">
  ${bill.first_photo_id ? `<img src="/photos/${bill.first_photo_id}/thumb" alt="" loading="lazy">` : '<span class="no-img"></span>'}
  <span class="bill-info">
    <strong class="reg">${esc(formatReg(bill.reg_no))}</strong>
    <span>${esc(label)}: ${esc(dateOf(bill))}</span>
    <span class="muted">${esc(t('pagesCount', { n: bill.photo_count }))}</span>
  </span>
</a>`;
  }

  return {
    login(ctx) {
      return layout(ctx, {
        showNav: false,
        body: `<form method="post" action="/login" class="stack">
  <h1 class="center">${esc(ctx.t('appName'))}</h1>
  <label for="password">${esc(ctx.t('password'))}</label>
  <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
  <label class="check"><input type="checkbox" id="show-password"> ${esc(ctx.t('showPassword'))}</label>
  <button type="submit" class="btn primary">${esc(ctx.t('signIn'))}</button>
</form>
<script src="/static/login.js" defer></script>`,
      });
    },

    home(ctx) {
      const { t } = ctx;
      return layout(ctx, {
        showNav: false,
        body: `<div class="home">
  <a class="big-btn add" href="/add"><svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h2.6l1.6-2.2h6.6L16.9 7h2.6A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z"/><circle cx="12" cy="13" r="3.6"/></svg>${esc(t('addBill'))}</a>
  <a class="big-btn find" href="/search"><svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>${esc(t('findBills'))}</a>
</div>
<div class="home-links">
  <a class="link-btn" href="/backup">${esc(t('backup'))}</a>
  <form method="post" action="/logout"><button class="link-btn" type="submit">${esc(t('signOut'))}</button></form>
</div>`,
      });
    },

    addBill(ctx, { reg = '', billDate = '', today, maxPhotos }) {
      const { t } = ctx;
      return layout(ctx, {
        title: t('addBill'),
        back: '/',
        showNav: false,
        titleInHeader: true,
        body: `<form id="add-form" method="post" action="/bills" enctype="multipart/form-data" class="stack" novalidate>
  <label for="reg">${esc(t('carNumber'))}</label>
  <input id="reg" name="reg" value="${esc(reg)}" required autocomplete="off" autocapitalize="characters"
    autocorrect="off" spellcheck="false" maxlength="16" class="reg-input" placeholder="${esc(t('carNumberHint'))}">

  <label>${esc(t('billPhotos'))}</label>
  <div id="previews" class="previews"></div>
  <div class="photo-btns">
    <label class="btn secondary file-btn" for="camera-input"><svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h2.6l1.6-2.2h6.6L16.9 7h2.6A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z"/><circle cx="12" cy="13" r="3.6"/></svg><span id="camera-text">${esc(t('takePhoto'))}</span></label>
    <input id="camera-input" type="file" accept="image/*" capture="environment" class="visually-hidden">
    <label class="btn secondary file-btn" for="photo-input"><svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.8"/><path d="m21 15.5-5-5L5 20"/></svg><span id="gallery-text">${esc(t('chooseGallery'))}</span></label>
    <input id="photo-input" type="file" accept="image/*" multiple class="visually-hidden">
  </div>

  <label for="bill_date">${esc(t('billDateEmptyToday'))}</label>
  <div class="date-field">
    <span id="bill_date_text" class="date-text${billDate ? '' : ' empty'}">${esc(billDate ? fmtDate(billDate) : t('datePlaceholder'))}</span>
    <svg class="date-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>
    <input id="bill_date" name="bill_date" type="date" class="date-native" value="${esc(billDate)}" max="${esc(today)}">
  </div>

  <p id="form-error" class="notice err" role="alert" hidden></p>
  <div id="dup-box" class="confirm-box" role="alertdialog" aria-labelledby="dup-q" hidden>
    <p id="dup-q" class="lead">${esc(t('dupQuestion'))}</p>
    <p>${esc(t('dupExplain'))}</p>
    <button id="dup-yes" type="button" class="btn primary">${esc(t('saveAnyway'))}</button>
    <button id="dup-no" type="button" class="btn secondary">${esc(t('cancel'))}</button>
  </div>
  <button id="save-btn" type="submit" class="btn primary">${esc(t('saveBill'))}</button>
  <div id="progress" class="progress" hidden><div></div></div>
</form>
<script id="i18n" type="application/json">${JSON.stringify({ ...clientStrings(t), maxPhotos }).replace(/</g, '\\u003c')}</script>
<script src="/static/add.js" defer></script>`,
      });
    },

    search(ctx, { q, cars, recent }) {
      const { t } = ctx;
      let results = '';
      if (cars?.length) {
        results = `<h2>${esc(t('carsFound'))}</h2><div class="list">${cars
          .map((c) => `<a class="car-row" href="/cars/${encodeURIComponent(c.reg_no)}">
  <strong class="reg">${esc(formatReg(c.reg_no))}</strong>
  <span>${esc(t('billsCount', { n: c.bill_count }))} · ${esc(t('lastBill', { d: fmtDate(c.last_date, timeZone) }))}</span>
</a>`)
          .join('')}</div>`;
      } else if (cars) {
        results = `<p class="notice">${esc(t('noResults', { q: formatReg(q) }))}</p>
${isValidReg(q) ? `<a class="btn secondary" href="/add?reg=${encodeURIComponent(q)}">${esc(t('addBillFor', { reg: formatReg(q) }))}</a>` : ''}`;
      } else if (recent?.length) {
        results = `<h2>${esc(t('recentBills'))}</h2><div class="list">${recent.map((b) => billCard(t, b)).join('')}</div>`;
      }
      return layout(ctx, {
        title: t('findBills'),
        back: '/',
        body: `<form method="get" action="/search" class="stack">
  <label for="q">${esc(t('searchLabel'))}</label>
  <input id="q" name="q" value="${esc(q)}" autocomplete="off" autocapitalize="characters" autocorrect="off"
    spellcheck="false" maxlength="16" class="reg-input" ${q ? '' : 'autofocus'}>
  <button type="submit" class="btn primary">${esc(t('search'))}</button>
</form>
${results}`,
      });
    },

    car(ctx, { reg, bills }) {
      const { t } = ctx;
      return layout(ctx, {
        title: t('allBillsFor', { reg: formatReg(reg) }),
        back: '/search',
        body: `<div class="list">${bills.map((b) => billCard(t, b)).join('')}</div>
<a class="btn secondary" href="/add?reg=${encodeURIComponent(reg)}">${esc(t('addBillFor', { reg: formatReg(reg) }))}</a>`,
      });
    },

    bill(ctx, { bill }) {
      const { t } = ctx;
      const dateLine = bill.bill_date
        ? `${t('billDate')}: ${dateOf(bill)}`
        : `${t('uploadedOn')}: ${dateOf(bill)}`;
      return layout(ctx, {
        title: formatReg(bill.reg_no),
        back: `/cars/${encodeURIComponent(bill.reg_no)}`,
        body: `<p class="lead">${esc(dateLine)}</p>
<p class="help">${esc(t('tapToZoom'))}</p>
<div class="photos">${bill.photos
          .map((p) => `<figure><a href="/bills/${bill.id}/pages/${p.position}"><img src="/photos/${p.id}" alt="${esc(t('pageN', { n: p.position }))}"></a>
<figcaption>${esc(t('pageN', { n: p.position }))}</figcaption></figure>`)
          .join('')}</div>
<a class="btn secondary" href="/cars/${encodeURIComponent(bill.reg_no)}">${esc(t('allBillsFor', { reg: formatReg(bill.reg_no) }))}</a>
<a class="btn secondary" href="/bills/${bill.id}/edit">${esc(t('changeNumber'))}</a>
<a class="btn danger-outline" href="/bills/${bill.id}/delete">${esc(t('deleteBill'))}</a>`,
      });
    },

    editBill(ctx, { bill, reg }) {
      const { t } = ctx;
      return layout(ctx, {
        title: t('changeNumber'),
        back: `/bills/${bill.id}`,
        body: `<form method="post" action="/bills/${bill.id}/edit" class="stack">
  <label for="reg">${esc(t('newCarNumber'))}</label>
  <input id="reg" name="reg" value="${esc(reg ?? bill.reg_no)}" required autocomplete="off" autocapitalize="characters"
    autocorrect="off" spellcheck="false" maxlength="16" class="reg-input">
  <p class="help">${esc(t('carNumberHint'))}</p>
  <button type="submit" class="btn primary">${esc(t('saveChange'))}</button>
  <a class="btn secondary" href="/bills/${bill.id}">${esc(t('cancel'))}</a>
</form>`,
      });
    },

    deleteBill(ctx, { bill }) {
      const { t } = ctx;
      return layout(ctx, {
        title: t('deleteQuestion'),
        back: `/bills/${bill.id}`,
        body: `${billCard(t, bill)}
<p class="lead">${esc(t('deleteExplain'))}</p>
<form method="post" action="/bills/${bill.id}/delete" class="stack">
  <button type="submit" class="btn danger">${esc(t('yesDelete'))}</button>
  <a class="btn secondary" href="/bills/${bill.id}">${esc(t('cancel'))}</a>
</form>`,
      });
    },

    viewer(ctx, { bill, photo }) {
      const { t } = ctx;
      const total = bill.photos.length;
      const n = photo.position;
      const pageUrl = (i) => `/bills/${bill.id}/pages/${i}`;
      return layout(ctx, {
        title: formatReg(bill.reg_no),
        bare: true,
        bodyClass: 'viewer',
        body: `<header class="viewer-top">
  <span class="viewer-count">${esc(t('pageOf', { n, total }))}</span>
  <a id="viewer-close" class="viewer-btn" href="/bills/${bill.id}">${esc(t('close'))}</a>
</header>
<p class="viewer-help">${esc(t('zoomHelp'))}</p>
<div class="viewer-img"><img id="viewer-img" src="/photos/${photo.id}" alt="${esc(t('pageN', { n }))}"></div>
${total > 1 ? `<nav class="viewer-nav">
  ${n > 1 ? `<a id="viewer-prev" class="viewer-btn" href="${pageUrl(n - 1)}">${esc(t('prevPage'))}</a>` : '<span></span>'}
  ${n < total ? `<a id="viewer-next" class="viewer-btn" href="${pageUrl(n + 1)}">${esc(t('nextPage'))}</a>` : '<span></span>'}
</nav>` : ''}
<script src="/static/viewer.js" defer></script>`,
      });
    },

    backup(ctx, { backups }) {
      const { t } = ctx;
      const rows = backups.map((b) => `<li><strong>${esc(fmtTaken(b.takenAt))}</strong> <span class="muted">· ${esc(t(`backupKind_${b.kind}`))}</span></li>`).join('');
      return layout(ctx, {
        title: t('backup'),
        back: '/',
        body: `<p>${esc(t('backupHelp'))}</p>
<form method="post" action="/backup" class="stack"><button type="submit" class="btn primary">${esc(t('backupNow'))}</button></form>
<h2>${esc(t('lastBackups'))}</h2>
${rows ? `<ul class="backup-list">${rows}</ul>` : `<p class="muted">${esc(t('noBackups'))}</p>`}
<p class="help">${esc(t('restoreHelp'))}</p>`,
      });
    },

    notFound(ctx) {
      return layout(ctx, { title: ctx.t('notFound'), back: '/', body: '' });
    },
  };
}
