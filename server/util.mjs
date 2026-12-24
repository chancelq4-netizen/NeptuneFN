import crypto from 'node:crypto';

export const nowIso = () => new Date().toISOString();

export const uid = (prefix = '') => {
  const raw = crypto.randomBytes(10).toString('hex');
  return prefix ? `${prefix}_${raw}` : raw;
};

export const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

export function safeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ''));
  const bb = Buffer.from(String(b ?? ''));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password, hash, salt) {
  if (!hash || !salt) return false;
  try {
    const candidate = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(String(hash), 'hex');
    if (candidate.length !== expected.length) return false;
    return crypto.timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function licenseCode() {
  const group = () => {
    let out = '';
    for (let i = 0; i < 4; i += 1) out += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    return out;
  };
  return `NEPTUNE-FN-${group()}-${group()}-${group()}`;
}

export const normalizeCode = (code) => String(code || '').trim().toUpperCase().replace(/\s+/g, '');

export function apiKeySecret() {
  const body = crypto.randomBytes(30).toString('base64url').replace(/[-_]/g, 'x');
  return { prefix: `nfk_${body.slice(0, 6)}`, secret: `nfk_${body}` };
}

// Chiffrement AES-256-GCM (utilisé pour la révélation unique des clés API).
const deriveKey = (secret) => crypto.scryptSync(String(secret), 'neptune-fn::api-key', 32);

export function encryptSecret(plain, secret) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(secret), iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return { data: data.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
}

export function decryptSecret(payload, secret) {
  if (!payload || !payload.data) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(secret), Buffer.from(payload.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(payload.data, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export const jsonSafe = (value, max = 1200) => {
  if (value === undefined || value === null) return null;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

export function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || '';
}

// Limiteur de débit en mémoire (fenêtre glissante) — protège l'API publique.
const buckets = new Map();
export function rateLimit(key, { limit = 60, windowMs = 60_000 } = {}) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || now - bucket.start > windowMs) {
    buckets.set(key, { start: now, count: 1 });
    return { allowed: true, remaining: limit - 1, resetAt: now + windowMs };
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    return { allowed: false, remaining: 0, resetAt: bucket.start + windowMs };
  }
  return { allowed: true, remaining: limit - bucket.count, resetAt: bucket.start + windowMs };
}

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) if (now - bucket.start > 600_000) buckets.delete(key);
}, 120_000).unref?.();
