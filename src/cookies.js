// Reading the Cookie header and writing Set-Cookie with the app's usual attributes.

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const value = part.slice(i + 1).trim();
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(value);
    } catch {
      out[part.slice(0, i).trim()] = value;
    }
  }
  return out;
}

export const readCookie = (req, name) => parseCookies(req.headers.cookie)[name];

// Secure is added whenever the visit came over HTTPS (directly or through the tunnel).
export function setCookie(req, res, name, value, { maxAge, path = '/', sameSite = 'Lax', httpOnly = true }) {
  const attrs = [`${name}=${value}`, `Path=${path}`, ...(httpOnly ? ['HttpOnly'] : []), `SameSite=${sameSite}`,
    `Max-Age=${maxAge}`, ...(req.secure ? ['Secure'] : [])];
  res.append('Set-Cookie', attrs.join('; '));
}

export const clearCookie = (req, res, name, opts = {}) => setCookie(req, res, name, '', { ...opts, maxAge: 0 });
