// A software passkey authenticator for tests: makes real P-256 keys and signs WebAuthn responses
// the way a phone would, with switches to produce every kind of bad response.
import crypto from 'node:crypto';

const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
const b64 = (b) => Buffer.from(b).toString('base64url');
const u16 = (n) => Buffer.from([n >> 8, n & 255]);
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

function head(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  const b = Buffer.alloc(3);
  b[0] = (major << 5) | 25;
  b.writeUInt16BE(n, 1);
  return b;
}

// Just enough CBOR for attestation objects and COSE keys.
export function cbor(v) {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), Buffer.from(v)]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error(`cbor: unsupported ${typeof v}`);
}

export const FLAGS = { UP: 0x01, UV: 0x04, AT: 0x40 };

export function createAuthenticator() {
  const creds = [];

  return {
    creds,

    /** Answers navigator.credentials.create() for the given server options. */
    register(options, origin, { rpId = options.rp.id, type = 'webauthn.create', challenge = options.challenge,
      flags = FLAGS.UP | FLAGS.UV | FLAGS.AT, id } = {}) {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const jwk = publicKey.export({ format: 'jwk' });
      const coseKey = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
      const credId = id ?? crypto.randomBytes(32);
      const authData = Buffer.concat([sha256(rpId), Buffer.from([flags]), u32(0), Buffer.alloc(16), u16(credId.length), credId, coseKey]);
      const clientData = Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
      const attestationObject = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
      creds.push({ id: credId, privateKey, counter: 0, userHandle: options.user.id });
      return {
        id: b64(credId),
        rawId: b64(credId),
        type: 'public-key',
        response: { clientDataJSON: b64(clientData), attestationObject: b64(attestationObject), transports: ['internal', 'hybrid'] },
        authenticatorAttachment: 'platform',
        clientExtensionResults: {},
      };
    },

    /** Answers navigator.credentials.get() for the given server options. */
    assert(options, origin, { cred = creds.at(-1), rpId = options.rpId, type = 'webauthn.get', challenge = options.challenge,
      flags = FLAGS.UP | FLAGS.UV, counter, signWith } = {}) {
      cred.counter = counter ?? cred.counter + 1;
      const authData = Buffer.concat([sha256(rpId), Buffer.from([flags]), u32(cred.counter)]);
      const clientData = Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
      const signature = crypto.sign('sha256', Buffer.concat([authData, sha256(clientData)]), signWith ?? cred.privateKey);
      return {
        id: b64(cred.id),
        rawId: b64(cred.id),
        type: 'public-key',
        response: { clientDataJSON: b64(clientData), authenticatorData: b64(authData), signature: b64(signature), userHandle: cred.userHandle },
        authenticatorAttachment: 'platform',
        clientExtensionResults: {},
      };
    },
  };
}
