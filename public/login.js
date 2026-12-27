const password = document.getElementById('password');
document.getElementById('show-password').addEventListener('change', (e) => {
  password.type = e.target.checked ? 'text' : 'password';
});
// Start in the password box, unless passkey sign-in (shown by passkey.js) is the main way in.
if (document.getElementById('passkey-box').hidden) password.focus();
