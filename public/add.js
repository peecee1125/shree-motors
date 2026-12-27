// Add Bill page.
//  - Each picked photo is shrunk right away (about 2200px JPEG + a small thumbnail), so the phone only holds
//    small copies and Save can start uploading immediately.
//  - The form (car number, date, photos) is kept on the phone as a draft until saved.
//  - With no internet, the bill is kept on the phone and common.js uploads it later.
(() => {
  const S = JSON.parse(document.getElementById('i18n').textContent);
  const $ = (id) => document.getElementById(id);
  const form = $('add-form');
  const regInput = $('reg');
  const dateInput = $('bill_date');
  const dateText = $('bill_date_text');
  const dateClear = $('date-clear');
  const previews = $('previews');
  const cameraText = $('camera-text');
  const errorBox = $('form-error');
  const note = $('draft-note');
  const saveBtn = $('save-btn');
  const progress = $('progress');
  const dupBox = $('dup-box');
  const store = window.SMStore;
  const regRules = S.regRules.map((r) => new RegExp(r));
  const MAX_SIDE = 2200;
  const THUMB_SIDE = 320;
  const IDLE_TIMEOUT_MS = 45000;
  const DRAFT_MAX_AGE_MS = 24 * 3600 * 1000;

  const fileInputs = [$('camera-input'), $('photo-input')];
  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  /** @type {{photo: Blob|null, thumb: Blob|null, url: string|null, name: string, ready: Promise<void>}[]} */
  let pages = [];
  let queue = Promise.resolve();
  let saving = false;

  const normalizeReg = (v) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const isValidReg = (reg) => regRules.every((r) => r.test(reg));

  function showError(msg, focusEl) {
    errorBox.textContent = msg;
    errorBox.hidden = !msg;
    if (!msg) return;
    if (focusEl) focusEl.focus();
    errorBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  const showNote = (msg, kind = '') => {
    note.textContent = msg;
    note.className = `notice ${kind}`.trim();
    note.hidden = !msg;
  };

  // ---- Photos ----
  function render() {
    previews.replaceChildren(...pages.map((p, i) => {
      const box = document.createElement('div');
      box.className = p.photo ? 'preview' : 'preview busy';
      const img = document.createElement('img');
      img.alt = '';
      if (p.url) img.src = p.url;
      const label = document.createElement('span');
      label.textContent = p.photo ? S.pageN.replace('{n}', i + 1) : '…';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('aria-label', `${S.remove} ${S.pageN.replace('{n}', i + 1)}`);
      btn.innerHTML = '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
      btn.onclick = () => {
        if (p.url) URL.revokeObjectURL(p.url);
        pages = pages.filter((x) => x !== p);
        render();
        saveDraft();
      };
      box.append(img, label, btn);
      return box;
    }));
    cameraText.textContent = pages.length ? S.takeNextPhoto : S.takePhoto;
  }

  const loadImage = (blob) => new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(blob);
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });

  const toJpeg = (img, maxSide, quality) => new Promise((resolve) => {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((b) => {
      canvas.width = canvas.height = 0; // free the pixels now; old iPhones run out of memory otherwise
      resolve(b);
    }, 'image/jpeg', quality);
  });

  // Phone photos are often 3-5 MB; a ~2200px JPEG keeps bills readable and uploads fast.
  async function shrink(file) {
    const img = await loadImage(file);
    if (!img) return { photo: file, thumb: null };
    const big = Math.max(img.naturalWidth, img.naturalHeight) > MAX_SIDE;
    const keep = !big && file.type === 'image/jpeg' && file.size < 1.5e6;
    const shrunk = keep ? null : await toJpeg(img, MAX_SIDE, 0.85);
    const thumb = await toJpeg(img, THUMB_SIDE, 0.7);
    img.src = '';
    // Always send JPEG unless the original is already a smaller JPEG; other formats (e.g. iPhone HEIC)
    // can't be shown by every browser.
    const useShrunk = shrunk && (file.type !== 'image/jpeg' || shrunk.size < file.size);
    return { photo: useShrunk ? shrunk : file, thumb };
  }

  function addFiles(files) {
    for (const file of files) {
      if (pages.length >= S.maxPhotos) {
        showError(S.err_photo_count);
        break;
      }
      const page = { photo: null, thumb: null, url: null, name: file.name };
      // One photo at a time, so only one full-size image is in memory.
      page.ready = queue = queue.then(async () => {
        const { photo, thumb } = await shrink(file).catch(() => ({ photo: file, thumb: null }));
        Object.assign(page, { photo, thumb, name: photo === file ? file.name : 'page.jpg' });
        page.url = URL.createObjectURL(thumb || photo);
        if (pages.includes(page)) {
          render();
          saveDraft();
        }
      });
      pages.push(page);
    }
    if (pages.length) showError('');
    render();
  }

  for (const input of fileInputs) {
    input.addEventListener('change', () => {
      if (saving) return;
      addFiles([...input.files]);
      input.value = '';
    });
  }

  // ---- Car number & date ----
  regInput.addEventListener('input', () => {
    const pos = regInput.selectionStart;
    regInput.value = regInput.value.toUpperCase();
    regInput.setSelectionRange(pos, pos);
    saveDraft();
  });

  const showDate = () => {
    const v = dateInput.value;
    dateText.textContent = v ? v.split('-').reverse().join('/') : S.datePlaceholder;
    dateText.classList.toggle('empty', !v);
    dateClear.hidden = !v;
  };
  for (const ev of ['change', 'input']) {
    dateInput.addEventListener(ev, () => {
      showDate();
      saveDraft();
    });
  }
  dateInput.addEventListener('click', () => {
    try { dateInput.showPicker(); } catch { /* not supported: the tap opens it anyway */ }
  });
  dateClear.addEventListener('click', () => {
    dateInput.value = '';
    showDate();
    saveDraft();
  });

  // ---- Draft ----
  let draftTimer;
  function saveDraft() {
    if (!store || saving) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      const ready = pages.filter((p) => p.photo);
      if (!ready.length && !regInput.value) return store.clearDraft();
      store.putDraft({
        reg: regInput.value,
        billDate: dateInput.value,
        savedAt: Date.now(),
        pages: ready.map(({ photo, thumb, name }) => ({ photo, thumb, name })),
      });
    }, 300);
  }

  async function restoreDraft() {
    if (!store) return;
    const draft = await store.getDraft();
    if (!draft || !draft.pages?.length || Date.now() - draft.savedAt > DRAFT_MAX_AGE_MS) return;
    // Opened as "Add bill for <car>": don't swap in a draft for a different car.
    if (regInput.value && normalizeReg(regInput.value) !== normalizeReg(draft.reg || '')) return;
    regInput.value = draft.reg || regInput.value;
    dateInput.value = draft.billDate || '';
    showDate();
    pages = draft.pages.map((p) => ({ ...p, url: URL.createObjectURL(p.thumb || p.photo), ready: Promise.resolve() }));
    render();
    showNote(S.draftRestored);
  }

  // ---- Save ----
  const setSaving = (on) => {
    saving = on;
    saveBtn.disabled = on;
    fileInputs.forEach((i) => { i.disabled = on; });
  };
  const resetSave = () => {
    setSaving(false);
    saveBtn.disabled = false;
    saveBtn.textContent = S.saveBill;
    progress.hidden = true;
  };
  const fail = (msg) => {
    resetSave();
    showError(msg);
  };

  // Resolves true if the user wants to go ahead (or there's nothing to warn about).
  async function confirmDuplicate(reg) {
    try {
      const qs = new URLSearchParams({ reg, date: dateInput.value });
      const res = await fetch(`/api/same-day?${qs}`, { headers: { accept: 'application/json' } });
      const { count } = await res.json();
      if (!count) return true;
    } catch {
      return true;
    }
    dupBox.hidden = false;
    saveBtn.hidden = true;
    $('dup-yes').focus();
    dupBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return new Promise((resolve) => {
      const done = (ok) => {
        dupBox.hidden = true;
        saveBtn.hidden = false;
        if (!ok) saveBtn.focus();
        resolve(ok);
      };
      $('dup-yes').onclick = () => done(true);
      $('dup-no').onclick = () => done(false);
    });
  }

  function finished(dest) {
    store?.clearDraft();
    location.assign(dest);
  }

  // No internet: keep the bill on the phone; common.js uploads it when the connection is back.
  async function keepForLater(bill) {
    const id = store && (await store.addOutbox({ ...bill, billDate: bill.billDate || S.today, savedAt: Date.now() }));
    if (!id) return fail(S.err_network);
    await store.clearDraft();
    pages.forEach((p) => p.url && URL.revokeObjectURL(p.url));
    pages = [];
    form.reset();
    regInput.value = '';
    showDate();
    render();
    resetSave();
    showError('');
    showNote(S.savedOffline, 'outbox');
    note.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.SMSyncOutbox?.();
  }

  function upload(bill) {
    const xhr = new XMLHttpRequest();
    let idleTimer;
    // Give up if nothing has been sent for a while, instead of spinning forever on a weak signal.
    const armIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        xhr.abort();
        keepForLater(bill);
      }, IDLE_TIMEOUT_MS);
    };
    xhr.open('POST', form.action);
    xhr.upload.onprogress = (ev) => {
      armIdle();
      if (!ev.lengthComputable) return;
      const pct = Math.round((ev.loaded / ev.total) * 100);
      progress.firstElementChild.style.width = `${pct}%`;
      progress.setAttribute('aria-valuenow', pct);
    };
    xhr.onload = () => {
      clearTimeout(idleTimer);
      // The server answers with a redirect: either to the saved bill or back to /add with an error.
      const dest = new URL(xhr.responseURL || '/', location.href);
      if (xhr.status === 401) return location.assign('/login');
      if (xhr.status === 200 && dest.pathname.startsWith('/bills/')) return finished(dest);
      if (xhr.status === 200 && dest.pathname === '/add') {
        return fail(S[`err_${dest.searchParams.get('error')}`] || S.err_network);
      }
      fail(S.err_network);
    };
    xhr.onerror = () => {
      clearTimeout(idleTimer);
      keepForLater(bill);
    };
    armIdle();
    xhr.send(window.SMBillForm(bill));
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (saving) return;
    showError('');
    const reg = normalizeReg(regInput.value);
    if (!isValidReg(reg)) return showError(S.err_reg, regInput);
    if (!pages.length) return showError(S.err_photo);

    setSaving(true);
    if (!(await confirmDuplicate(reg))) return resetSave();

    saveBtn.textContent = S.preparing;
    while (pages.some((p) => !p.photo)) await Promise.all(pages.map((p) => p.ready));
    saveBtn.textContent = S.saving;
    progress.hidden = false;
    progress.firstElementChild.style.width = '0';

    const bill = {
      clientId: newId(),
      reg: regInput.value,
      billDate: dateInput.value,
      pages: pages.map(({ photo, thumb, name }) => ({ photo, thumb, name })),
    };
    if (!navigator.onLine) return keepForLater(bill);
    upload(bill);
  });

  showDate();
  restoreDraft();
})();
