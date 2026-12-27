// Passkey sign-in (login page) and adding a passkey for this phone (passkeys page).
(() => {
  const data = document.getElementById('passkey-i18n');
  if (!data) return;
  const s = JSON.parse(data.textContent);
  const FLAG = 'sm_passkey';
  const supported = Boolean(window.PublicKeyCredential && window.isSecureContext && navigator.credentials);
  const remember = (on) => {
    try {
      if (on) localStorage.setItem(FLAG, '1');
      else localStorage.removeItem(FLAG);
    } catch {}
  };
  const remembered = () => {
    try {
      return localStorage.getItem(FLAG) === '1';
    } catch {
      return false;
    }
  };

  const toBytes = (b64url) => {
    const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64url.length / 4) * 4, '=');
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  };
  const toB64url = (buf) => {
    let bin = '';
    for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const withIds = (list) => (list || []).map((c) => ({ ...c, id: toBytes(c.id) }));

  function credentialJSON(cred) {
    const r = cred.response;
    const response = { clientDataJSON: toB64url(r.clientDataJSON) };
    if (r.attestationObject) {
      response.attestationObject = toB64url(r.attestationObject);
      response.transports = r.getTransports ? r.getTransports() : [];
    } else {
      response.authenticatorData = toB64url(r.authenticatorData);
      response.signature = toB64url(r.signature);
      if (r.userHandle) response.userHandle = toB64url(r.userHandle);
    }
    return {
      id: cred.id,
      rawId: toB64url(cred.rawId),
      type: cred.type,
      response,
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
    };
  }

  async function post(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    let json = {};
    try {
      json = await res.json();
    } catch {}
    if (!res.ok) throw Object.assign(new Error(json.error || 'network'), { apiCode: json.error || 'network' });
    return json;
  }

  const errorBox = document.getElementById('passkey-error');
  function showError(code) {
    if (!errorBox) return;
    errorBox.textContent = code ? s[`err_${code}`] || s.err_passkey : '';
    errorBox.hidden = !code;
  }
  // Closing the phone's passkey sheet is not an error worth showing.
  const cancelled = (err) => err && (err.name === 'NotAllowedError' || err.name === 'AbortError');
  // Server answers carry apiCode; a failed fetch (no internet) is a TypeError.
  const codeOf = (err, fallback) => err.apiCode || (err instanceof TypeError ? 'network' : fallback);

  function busy(btn, on, label) {
    btn.disabled = on;
    const span = btn.querySelector('span');
    if (span) span.textContent = on ? s.passkeyWaiting : label;
  }

  // ---- Login page ----
  const box = document.getElementById('passkey-box');
  if (box && supported) {
    const main = document.getElementById('passkey-btn');
    const alt = document.getElementById('passkey-alt');
    // Phones that already signed in with a passkey get it as the big main button.
    if (remembered()) {
      box.hidden = false;
      document.getElementById('passkey-or').hidden = false;
      const submit = document.getElementById('password-submit');
      submit.classList.replace('primary', 'secondary');
    } else {
      alt.hidden = false;
    }

    async function signIn(btn) {
      showError(null);
      busy(btn, true, s.passkeySignIn);
      try {
        const options = await post('/passkey/login/options');
        const cred = await navigator.credentials.get({
          publicKey: { ...options, challenge: toBytes(options.challenge), allowCredentials: withIds(options.allowCredentials) },
        });
        const result = await post('/passkey/login', credentialJSON(cred));
        remember(true);
        location.assign(result.next || '/');
        return;
      } catch (err) {
        if (err.apiCode === 'passkey_unknown') remember(false);
        if (!cancelled(err)) showError(codeOf(err, 'passkey'));
      }
      busy(btn, false, s.passkeySignIn);
    }
    main.addEventListener('click', () => signIn(main));
    alt.addEventListener('click', () => signIn(alt));
  }

  // ---- Passkeys page ----
  const form = document.getElementById('passkey-add');
  if (form && supported) {
    form.hidden = false;
    document.getElementById('passkey-unsupported').hidden = true;
    const btn = document.getElementById('passkey-add-btn');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError(null);
      busy(btn, true, s.addPasskey);
      try {
        const options = await post('/passkeys/options', {
          label: form.elements.label.value,
          password: form.elements.password.value,
        });
        const cred = await navigator.credentials.create({
          publicKey: {
            ...options,
            challenge: toBytes(options.challenge),
            user: { ...options.user, id: toBytes(options.user.id) },
            excludeCredentials: withIds(options.excludeCredentials),
          },
        });
        const result = await post('/passkeys', credentialJSON(cred));
        remember(true);
        location.assign(result.next);
        return;
      } catch (err) {
        // The phone refuses when it already holds one of this app's passkeys.
        if (err.name === 'InvalidStateError') showError('passkey_exists');
        else if (!cancelled(err)) showError(codeOf(err, 'passkey_add'));
        if (err.apiCode === 'password') form.elements.password.value = '';
      }
      busy(btn, false, s.addPasskey);
    });
  }
})();
