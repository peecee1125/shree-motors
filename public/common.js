// Runs on every page:
//  - removes one-time ?msg= / ?error= from the address so Refresh or Back doesn't show them again
//  - uploads bills that were kept on the phone while there was no internet (see store.js)
(() => {
  const url = new URL(location.href);
  if (url.searchParams.has('msg') || url.searchParams.has('error')) {
    url.searchParams.delete('msg');
    url.searchParams.delete('error');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }

  // Shared with add.js: one bill -> the form the server expects.
  window.SMBillForm = (bill) => {
    const data = new FormData();
    if (bill.clientId) data.append('client_id', bill.clientId);
    data.append('reg', bill.reg);
    data.append('bill_date', bill.billDate || '');
    bill.pages.filter((p) => p.photo).forEach((p, i) => {
      data.append('photos', p.photo, p.name || `page-${i + 1}.jpg`);
      if (p.thumb) data.append('thumbs', p.thumb, `thumb-${i}.jpg`);
    });
    return data;
  };

  const store = window.SMStore;
  const banner = document.getElementById('outbox');
  const S = JSON.parse(document.getElementById('common-i18n')?.textContent || '{}');
  if (!store || !banner || location.pathname === '/login') return;

  const show = (text, failed = []) => {
    banner.replaceChildren();
    if (text) banner.append(Object.assign(document.createElement('p'), { textContent: text }));
    for (const bill of failed) {
      const p = document.createElement('p');
      p.className = 'outbox-failed';
      p.textContent = S.outboxFailed.replace('{reg}', bill.reg);
      const ok = document.createElement('button');
      ok.type = 'button';
      ok.className = 'btn secondary';
      ok.textContent = S.ok;
      ok.onclick = async () => {
        await store.deleteOutbox(bill.id);
        sync();
      };
      banner.append(p, ok);
    }
    banner.hidden = !banner.childElementCount;
  };
  let busy = false;
  let retryTimer;

  // The server answered but refused the bill (e.g. a photo it can't accept): retrying won't help.
  const refused = (res) => {
    const u = new URL(res.url);
    return u.pathname === '/add' && u.searchParams.has('error') && u.searchParams.get('error') !== 'network';
  };

  async function upload(pending) {
    for (const bill of pending) {
      let res;
      try {
        res = await fetch('/bills', { method: 'POST', body: window.SMBillForm(bill) });
      } catch {
        return; // still offline
      }
      if (res.status === 401) return; // signed out: try again after sign-in
      // Retrying a bill the server already saved is harmless: it is recognised by its clientId.
      if (res.ok && new URL(res.url).pathname.startsWith('/bills/')) await store.deleteOutbox(bill.id);
      else if (res.ok && refused(res)) await store.putOutbox({ ...bill, failed: true });
      else return;
    }
  }

  async function sync() {
    if (busy) return;
    busy = true;
    clearTimeout(retryTimer);
    try {
      const all = await store.listOutbox();
      let pending = all.filter((b) => !b.failed);
      const failed = all.filter((b) => b.failed);
      if (!pending.length) return show('', failed);
      if (!navigator.onLine) return show(S.outboxWaiting.replace('{n}', pending.length), failed);
      show(S.outboxUploading.replace('{n}', pending.length), failed);
      // Only one tab uploads at a time.
      if (navigator.locks) await navigator.locks.request('shree-outbox', () => upload(pending));
      else await upload(pending);
      const after = await store.listOutbox();
      pending = after.filter((b) => !b.failed);
      if (pending.length) {
        show(S.outboxWaiting.replace('{n}', pending.length), after.filter((b) => b.failed));
        retryTimer = setTimeout(sync, 60000);
      } else {
        show(S.outboxDone, after.filter((b) => b.failed));
        setTimeout(async () => show('', (await store.listOutbox()).filter((b) => b.failed)), 5000);
      }
    } finally {
      busy = false;
    }
  }

  window.SMSyncOutbox = sync;
  addEventListener('online', sync);
  sync();
})();
