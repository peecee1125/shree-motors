// Add Bill page: collects photos across several picks (one per bill page),
// shrinks them before upload, and shows upload progress.
(() => {
  const S = JSON.parse(document.getElementById('i18n').textContent);
  const form = document.getElementById('add-form');
  const input = document.getElementById('photo-input');
  const previews = document.getElementById('previews');
  const addText = document.getElementById('add-photo-text');
  const errorBox = document.getElementById('form-error');
  const saveBtn = document.getElementById('save-btn');
  const progress = document.getElementById('progress');
  const regInput = document.getElementById('reg');
  const MAX_SIDE = 2200;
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
      btn.textContent = S.remove;
      btn.onclick = () => {
        URL.revokeObjectURL(f.url);
        files.splice(i, 1);
        render();
      };
      row.append(img, label, btn);
      return row;
    }));
    addText.textContent = files.length ? S.addAnotherPage : S.addPhoto;
  }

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

  regInput.addEventListener('input', () => {
    const pos = regInput.selectionStart;
    regInput.value = regInput.value.toUpperCase();
    regInput.setSelectionRange(pos, pos);
  });

  // Phone photos are often 3-5 MB; a ~2000px JPEG keeps bills readable and uploads fast.
  function shrink(file) {
    return new Promise((resolve) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        if (scale === 1 && file.type === 'image/jpeg' && file.size < 1.5e6) return resolve(file);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => resolve(blob && blob.size < file.size ? blob : file), 'image/jpeg', 0.85);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(file);
      };
      img.src = url;
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const reg = regInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (reg.length < 5) return showError(S.err_reg);
    if (!files.length) return showError(S.err_photo);

    saveBtn.disabled = true;
    saveBtn.textContent = S.saving;
    progress.hidden = false;

    const data = new FormData();
    data.append('reg', regInput.value);
    data.append('bill_date', form.bill_date.value);
    for (const [i, f] of files.entries()) {
      const blob = await shrink(f.file);
      const name = blob === f.file ? f.file.name : `page-${i + 1}.jpg`;
      data.append('photos', blob, name);
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', form.action);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) progress.firstElementChild.style.width = `${(ev.loaded / ev.total) * 100}%`;
    };
    const fail = (msg) => {
      saveBtn.disabled = false;
      saveBtn.textContent = S.saveBill;
      progress.hidden = true;
      showError(msg);
    };
    xhr.onload = () => {
      // The server answers with a redirect: either to the saved bill or back to /add with an error.
      const dest = new URL(xhr.responseURL || '/', location.href);
      if (xhr.status === 200 && dest.pathname.startsWith('/bills/')) return location.assign(dest);
      if (xhr.status === 200 && dest.pathname === '/add') {
        const error = dest.searchParams.get('error');
        return fail(S[`err_${error}`] || S.err_network);
      }
      if (xhr.status === 401) return location.assign('/login');
      fail(S.err_network);
    };
    xhr.onerror = () => fail(S.err_network);
    xhr.send(data);
  });
})();
