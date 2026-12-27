// Passkey (WebAuthn) sign-in: each phone can register a passkey and then sign in with fingerprint,
// Face ID or the phone's screen lock instead of typing the workshop password.
import crypto from 'node:crypto';
import express from 'express';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { parseCookies } from './auth.js';

const CHALLENGE_COOKIE = 'sm_wa';
const CHALLENGE_MS = 5 * 60 * 1000;
const MAX_PENDING = 1000;
const MAX_LABEL = 40;

/** The origin and RP ID passkeys are bound to: PUBLIC_URL when set, otherwise the address of this request. */
export function relyingParty(config, req) {
  const origin = config.publicUrl || `${req.protocol}://${req.host}`;
  return { origin, rpID: new URL(origin).hostname };
}

export const cleanLabel = (s) => String(s ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);

// One-time challenges, kept on the server and found again through a short-lived cookie.
export function createChallengeStore() {
  const pending = new Map();
  const cookie = (req, value, maxAge) =>
    `${CHALLENGE_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${req.secure ? '; Secure' : ''}`;
  return {
    put(req, res, data) {
      const now = Date.now();
      for (const [id, entry] of pending) if (entry.exp <= now) pending.delete(id);
      while (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value);
      const id = crypto.randomBytes(18).toString('base64url');
      pending.set(id, { ...data, exp: now + CHALLENGE_MS });
      res.append('Set-Cookie', cookie(req, id, CHALLENGE_MS / 1000));
    },
    // Each challenge can be used once, for the kind of request it was made for.
    take(req, res, kind) {
      const id = parseCookies(req.headers.cookie)[CHALLENGE_COOKIE];
      res.append('Set-Cookie', cookie(req, '', 0));
      const entry = id && pending.get(id);
      if (!entry) return null;
      pending.delete(id);
      return entry.kind === kind && entry.exp > Date.now() ? entry : null;
    },
    get size() {
      return pending.size;
    },
  };
}

export function createPasskeyRoutes({ config, repo, auth }) {
  const challenges = createChallengeStore();
  const json = express.json({ limit: '32kb' });
  const fail = (res, status, error) => res.status(status).set('Cache-Control', 'no-store').json({ error });
  const ok = (res, body) => res.set('Cache-Control', 'no-store').json(body);

  // Routes anyone can reach (signing in).
  const open = express.Router();

  open.post('/passkey/login/options', async (req, res) => {
    if (auth.isLockedOut(req.ip)) return fail(res, 429, 'locked');
    const { rpID } = relyingParty(config, req);
    // No allowCredentials: the phone offers whichever Shree Motors passkey it has.
    const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
    challenges.put(req, res, { kind: 'login', challenge: options.challenge });
    ok(res, options);
  });

  open.post('/passkey/login', json, async (req, res) => {
    if (auth.isLockedOut(req.ip)) return fail(res, 429, 'locked');
    const pending = challenges.take(req, res, 'login');
    const body = req.body;
    if (!pending) return fail(res, 400, 'passkey');
    const passkey = typeof body?.id === 'string' && repo.passkeyByCredential(body.id);
    if (!passkey) {
      auth.recordFailure(req.ip);
      return fail(res, 400, 'passkey_unknown');
    }
    const { origin, rpID } = relyingParty(config, req);
    try {
      const { verified, authenticationInfo } = await verifyAuthenticationResponse({
        response: body,
        expectedChallenge: pending.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: {
          id: passkey.credential_id,
          publicKey: new Uint8Array(passkey.public_key),
          counter: passkey.counter,
          transports: passkey.transports,
        },
      });
      if (!verified) throw new Error('not verified');
      repo.passkeyUsed(passkey.id, authenticationInfo.newCounter);
    } catch {
      auth.recordFailure(req.ip);
      return fail(res, 400, 'passkey');
    }
    auth.clearFailures(req.ip);
    auth.login(req, res, { pk: passkey.id });
    ok(res, { ok: true, next: '/' });
  });

  // Routes for signed-in people (managing passkeys). Mounted after the sign-in check.
  const signedIn = express.Router();

  // Step 1 of adding a passkey: confirm the workshop password, then send the phone what it needs to make one.
  signedIn.post('/passkeys/options', json, async (req, res) => {
    if (auth.isLockedOut(req.ip)) return fail(res, 429, 'locked');
    if (!auth.checkPassword(req.ip, req.body?.password)) return fail(res, 401, 'password');
    const existing = repo.listPasskeys();
    const label = cleanLabel(req.body?.label) || req.t('phoneN', { n: existing.length + 1 });
    const { rpID } = relyingParty(config, req);
    const options = await generateRegistrationOptions({
      rpName: req.t('appName'),
      rpID,
      userID: crypto.randomBytes(16),
      userName: label,
      userDisplayName: label,
      attestationType: 'none',
      // A phone that already has one of our passkeys refuses to make a second.
      excludeCredentials: existing.map((p) => ({ id: p.credential_id, transports: p.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    challenges.put(req, res, { kind: 'register', challenge: options.challenge, label });
    ok(res, options);
  });

  // Step 2: check the new passkey and save it. This phone's session then belongs to the passkey.
  signedIn.post('/passkeys', json, async (req, res) => {
    const pending = challenges.take(req, res, 'register');
    if (!pending) return fail(res, 400, 'passkey_add');
    const { origin, rpID } = relyingParty(config, req);
    let info;
    try {
      const { verified, registrationInfo } = await verifyRegistrationResponse({
        response: req.body,
        expectedChallenge: pending.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
      if (!verified) throw new Error('not verified');
      info = registrationInfo;
    } catch {
      return fail(res, 400, 'passkey_add');
    }
    const { credential } = info;
    if (repo.passkeyByCredential(credential.id)) return fail(res, 409, 'passkey_exists');
    const id = repo.addPasskey({
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports,
      label: pending.label,
      deviceId: req.deviceId ?? null,
    });
    auth.login(req, res, { pk: id });
    ok(res, { ok: true, next: '/passkeys?msg=passkey_added' });
  });

  return { open, signedIn, challenges };
}
