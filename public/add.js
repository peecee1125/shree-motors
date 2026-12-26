// Add Bill page: collects photos across several picks (one per bill page),
// shrinks them before upload, and shows upload progress.
(() => {
  const S = JSON.parse(document.getElementById('i18n').textContent);
  const form = document.getElementById('add-form');
  const inputs = [document.getElementById('camera-input'), document.getElementById('photo-input')];
  const previews = document.getElementById('previews');
  const cameraText = document.getElementById('camera-text');
  const errorBox = document.getElementById('form-error');
  const saveBtn = document.getElementById('save-btn');
  const progress = document.getElementById('progress');
  const regInput = document.getElementById('reg');
  const dupBox = document.getElementById('dup-box');
  const MAX_SIDE = 2200;
  const THUMB_SIDE = 320;
  const IDLE_TIMEOUT_MS = 45000;
  const files = [];

  const showError = (msg) => {
    errorBox.textContent = msg;
    errorBox.hidden = !msg;
    if (msg) errorBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  function render() {
    previews.replaceChildren(...files.map((f, i) => {
      const row = document.createElement('div');
      row.className = 'preview';
      const img = document.createElement('img');
      img.src = f.url;
      img.alt = '';
      const label = document.createElement('span');
      label.textContent = S.pageN.replace('{n}', i + 1);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = '✕';
      btn.setAttribute('aria-label', `${S.remove} ${label.textContent}`);
      btn.onclick = () => {
        URL.revokeObjectURL(f.url);
        files.splice(i, 1);
        render();
      };
      row.append(img, label, btn);
      return row;
    }));
    cameraText.textContent = files.length ? S.takeNextPhoto : S.takePhoto;
  }

  const dateInput = form.bill_date;
  const dateText = document.getElementById('bill_date_text');
  const showDate = () => {
    const v = dateInput.value;
    dateText.textContent = v ? v.split('-').reverse().join('/') : S.datePlaceholder;
    dateText.classList.toggle('empty', !v);
  };
  dateInput.addEventListener('change', showDate);
  dateInput.addEventListener('input', showDate);
  dateInput.addEventListener('click', () => {
    try { dateInput.showPicker(); } catch { /* not supported: the tap opens it anyway */ }
  });

  for (const input of inputs) {
    input.addEventListener('change', () => {
      for (const file of input.files) {
        if (files.length >= S.maxPhotos) {
          showError(S.err_photo_count);
          break;
        }
        files.push({ file, url: URL.createObjectURL(file) });
      }
      input.value = '';
      if (files.length) showError('');
      render();
    });
  }

  regInput.addEventListener('input', () => {
    const pos = regInput.selectionStart;
    regInput.value = regInput.value.toUpperCase();
    regInput.setSelectionRange(pos, pos);
  });

  const loadImage = (file) => new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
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
    canvas.toBlob(resolve, 'image/jpeg', quality);
  });

  // Phone photos are often 3-5 MB; a ~2200px JPEG keeps bills readable and uploads fast.
  // Also makes a small thumbnail for lists.
  async function prepare(file) {
    const img = await loadImage(file);
    if (!img) return { photo: file, thumb: null };
    const big = Math.max(img.naturalWidth, img.naturalHeight) > MAX_SIDE;
    const keep = !big && file.type === 'image/jpeg' && file.size < 1.5e6;
    const shrunk = keep ? null : await toJpeg(img, MAX_SIDE, 0.85);
    const thumb = await toJpeg(img, THUMB_SIDE, 0.7);
    return { photo: shrunk && shrunk.size < file.size ? shrunk : file, thumb };
  }

  const resetSave = () => {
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
      const qs = new URLSearchParams({ reg, date: form.bill_date.value });
      const res = await fetch(`/api/same-day?${qs}`, { headers: { accept: 'application/json' } });
      const { count } = await res.json();
      if (!count) return true;
    } catch {
      return true;
    }
    dupBox.hidden = false;
    saveBtn.hidden = true;
    dupBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return new Promise((resolve) => {
      const done = (ok) => {
        dupBox.hidden = true;
        saveBtn.hidden = false;
        resolve(ok);
      };
      document.getElementById('dup-yes').onclick = () => done(true);
      document.getElementById('dup-no').onclick = () => done(false);
    });
  }

  function upload(data) {
    const xhr = new XMLHttpRequest();
    let idleTimer;
    // Fail if nothing has been sent for a while, instead of spinning forever on a weak signal.
    const armIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        xhr.abort();
        fail(S.err_timeout);
      }, IDLE_TIMEOUT_MS);
    };
    xhr.open('POST', form.action);
    xhr.upload.onprogress = (ev) => {
      armIdle();
      if (ev.lengthComputable) progress.firstElementChild.style.width = `${(ev.loaded / ev.total) * 100}%`;
    };
    xhr.onload = () => {
      clearTimeout(idleTimer);
      // The server answers with a redirect: either to the saved bill or back to /add with an error.
      const dest = new URL(xhr.responseURL || '/', location.href);
      if (xhr.status === 401) return location.assign('/login');
      if (xhr.status === 200 && dest.pathname.startsWith('/bills/')) return location.assign(dest);
      if (xhr.status === 200 && dest.pathname === '/add') {
        return fail(S[`err_${dest.searchParams.get('error')}`] || S.err_network);
      }
      fail(S.err_network);
    };
    xhr.onerror = () => {
      clearTimeout(idleTimer);
      fail(S.err_network);
    };
    armIdle();
    xhr.send(data);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (saveBtn.disabled) return;
    showError('');
    const reg = regInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (reg.length < 5) return showError(S.err_reg);
    if (!files.length) return showError(S.err_photo);

    saveBtn.disabled = true;
    if (!(await confirmDuplicate(reg))) return resetSave();
    saveBtn.textContent = S.saving;
    progress.hidden = false;
    progress.firstElementChild.style.width = '0';

    const data = new FormData();
    data.append('reg', regInput.value);
    data.append('bill_date', form.bill_date.value);
    for (const [i, f] of files.entries()) {
      const { photo, thumb } = await prepare(f.file);
      data.append('photos', photo, photo === f.file ? f.file.name : `page-${i + 1}.jpg`);
      if (thumb) data.append('thumbs', thumb, `thumb-${i}.jpg`);
    }
    upload(data);
  });
})();
