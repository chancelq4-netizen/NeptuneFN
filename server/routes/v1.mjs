// API publique NEPTUNE FN v1 — authentification par clé API secrète (côté serveur uniquement).
import express from 'express';
import { get, insert, run, all } from '../db.mjs';
import { nowIso, uid, sha256, clientIp, rateLimit, normalizeCode } from '../util.mjs';
import { audit } from '../audit.mjs';
import {
  validateLicense,
  activateLicense,
  deactivateLicense,
  revokeLicense,
  findLicense,
  derivedStatus,
} from '../licensing.mjs';

const router = express.Router();

// --- Limiteur de tentatives échouées (anti-force brute sur les codes de licence) ---
const failures = new Map();
const FAIL_WINDOW_MS = 5 * 60_000;
const FAIL_MAX = 10;

function failureKey(ip, code) {
  return `${ip}|${normalizeCode(code) || 'none'}`;
}
function checkFailures(ip, code) {
  const key = failureKey(ip, code);
  const entry = failures.get(key);
  if (!entry) return { blocked: false };
  if (Date.now() - entry.start > FAIL_WINDOW_MS) {
    failures.delete(key);
    return { blocked: false };
  }
  if (entry.count >= FAIL_MAX) {
    return { blocked: true, retryAfterSec: Math.ceil((entry.start + FAIL_WINDOW_MS - Date.now()) / 1000) };
  }
  return { blocked: false };
}
function recordFailure(ip, code) {
  const key = failureKey(ip, code);
  const entry = failures.get(key);
  if (!entry || Date.now() - entry.start > FAIL_WINDOW_MS) {
    failures.set(key, { start: Date.now(), count: 1 });
  } else {
    entry.count += 1;
  }
}
function clearFailures(ip, code) {
  failures.delete(failureKey(ip, code));
}
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of failures) if (now - entry.start > FAIL_WINDOW_MS) failures.delete(key);
}, 120_000).unref?.();

function extractKey(req) {
  const auth = String(req.headers.authorization || '');
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  const header = req.headers['x-api-key'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  return null;
}

function apiError(res, status, code, message, details) {
  res.status(status).json({ valid: false, error: { code, message, ...(details ? { details } : {}) } });
}

/** Authentifie la clé API, applique les limites de débit et journalise l'appel. */
async function apiAuth(req, res, next) {
  const started = Date.now();
  const ip = clientIp(req);
  const raw = extractKey(req);
  let keyRow = null;
  let failure = null;

  if (!raw) {
    failure = { status: 401, code: 'missing_api_key', message: 'En-tête Authorization: Bearer <clé> ou X-API-Key requis.' };
  } else {
    keyRow = await get('SELECT * FROM api_keys WHERE key_hash = ?', [sha256(raw)]);
    if (!keyRow) {
      failure = { status: 401, code: 'invalid_api_key', message: 'Clé API invalide.' };
    } else if (keyRow.status !== 'active') {
      failure = { status: 401, code: 'invalid_api_key', message: 'Clé API révoquée.' };
      keyRow = null;
    } else if (keyRow.expires_at && new Date(keyRow.expires_at).getTime() <= Date.now()) {
      failure = { status: 401, code: 'invalid_api_key', message: 'Clé API expirée.' };
    }
  }

  // Limite par IP (même en cas de clé invalide).
  const ipLimit = rateLimit(`ip:${ip}`, { limit: 240, windowMs: 60_000 });
  if (!ipLimit.allowed) {
    res.set('Retry-After', String(Math.ceil((ipLimit.resetAt - Date.now()) / 1000)));
    return apiError(res, 429, 'rate_limited', 'Trop de requêtes depuis cette adresse IP.');
  }

  if (failure) {
    res.on('finish', () => {
      insert('api_calls', {
        id: uid('call'),
        key_id: keyRow?.id || null,
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status: failure.status,
        license_code: null,
        ip,
        duration_ms: Date.now() - started,
        created_at: nowIso(),
      }).catch(() => {});
    });
    return apiError(res, failure.status, failure.code, failure.message);
  }

  const keyLimit = rateLimit(`key:${keyRow.id}`, { limit: 120, windowMs: 60_000 });
  res.set('X-RateLimit-Limit', '120');
  res.set('X-RateLimit-Remaining', String(keyLimit.remaining));
  res.set('X-RateLimit-Reset', String(Math.ceil(keyLimit.resetAt / 1000)));
  if (!keyLimit.allowed) {
    res.set('Retry-After', String(Math.ceil((keyLimit.resetAt - Date.now()) / 1000)));
    return apiError(res, 429, 'rate_limited', 'Limite de requêtes atteinte pour cette clé API.');
  }

  req.apiKey = keyRow;
  req.apiIp = ip;

  let licenseCode = null;
  const originalJson = res.json.bind(res);
  res.json = (payload) => {
    if (payload?.license?.code) licenseCode = payload.license.code;
    return originalJson(payload);
  };

  res.on('finish', () => {
    const stamp = nowIso();
    run('UPDATE api_keys SET last_used_at = ?, request_count = COALESCE(request_count, 0) + 1 WHERE id = ?', [stamp, keyRow.id]).catch(() => {});
    insert('api_calls', {
      id: uid('call'),
      key_id: keyRow.id,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      status: res.statusCode,
      license_code: licenseCode,
      ip,
      duration_ms: Date.now() - started,
      created_at: stamp,
    }).catch(() => {});
  });

  return next();
}

router.use(apiAuth);

const readLicenseCode = (req) => req.body?.license_key || req.body?.code || req.query?.license_key || req.headers['x-license-key'];

async function productInfo(productId) {
  if (!productId) return null;
  const p = await get('SELECT id, slug, name, version, category FROM products WHERE id = ?', [productId]);
  return p || null;
}

// POST /v1/licenses/validate
router.post('/licenses/validate', async (req, res) => {
  const code = readLicenseCode(req);
  if (!code) return apiError(res, 400, 'invalid_request', 'Champ requis : license_key.');
  const marker = checkFailures(req.apiIp, code);
  if (marker.blocked) {
    res.set('Retry-After', String(marker.retryAfterSec));
    return apiError(res, 429, 'too_many_failed_attempts', 'Trop de tentatives échouées pour cette licence. Réessayez plus tard.');
  }
  const machineId = req.body?.machine_id ? String(req.body.machine_id).slice(0, 200) : null;
  const result = await validateLicense(code, { machineId, ip: req.apiIp });
  if (!result.valid) {
    recordFailure(req.apiIp, code);
    const status = result.httpStatus || 403;
    return apiError(res, status, result.reason, failureMessage(result.reason));
  }
  clearFailures(req.apiIp, code);
  const product = await productInfo(result.license.product_id);
  return res.json({
    valid: true,
    status: derivedStatus(result.license),
    license: {
      code: result.license.code,
      product_id: result.license.product_id,
      product_slug: product?.slug || null,
      product_name: product?.name || null,
      product_version: product?.version || null,
      created_at: result.license.created_at,
      expires_at: result.license.expires_at,
      max_activations: Number(result.license.max_activations || 1),
      activations: Number(result.license.activations_count || 0),
      machine_id: result.license.machine_id || null,
    },
  });
});

// POST /v1/licenses/activate
router.post('/licenses/activate', async (req, res) => {
  const code = readLicenseCode(req);
  if (!code) return apiError(res, 400, 'invalid_request', 'Champ requis : license_key.');
  const machineId = req.body?.machine_id || req.body?.machineId;
  if (!machineId) return apiError(res, 400, 'invalid_request', 'Champ requis : machine_id.');
  const marker = checkFailures(req.apiIp, code);
  if (marker.blocked) {
    res.set('Retry-After', String(marker.retryAfterSec));
    return apiError(res, 429, 'too_many_failed_attempts', 'Trop de tentatives échouées pour cette licence. Réessayez plus tard.');
  }
  const result = await activateLicense(code, String(machineId).slice(0, 200), { ip: req.apiIp });
  if (!result.ok) {
    recordFailure(req.apiIp, code);
    const status = result.httpStatus || (result.reason === 'activation_limit_reached' ? 409 : 403);
    return apiError(res, status, result.reason, failureMessage(result.reason), result.details);
  }
  clearFailures(req.apiIp, code);
  const license = result.license;
  const otherActive = await all('SELECT machine_id FROM activations WHERE license_id = ? AND active = 1', [license.id]);
  return res.json({
    valid: true,
    status: 'active',
    activated: true,
    already_activated: Boolean(result.already),
    activation: {
      machine_id: String(machineId),
      activations: otherActive.length,
      max_activations: Number(license.max_activations || 1),
    },
    license: {
      code: license.code,
      product_id: license.product_id,
      expires_at: license.expires_at,
    },
  });
});

// POST /v1/licenses/deactivate
router.post('/licenses/deactivate', async (req, res) => {
  const code = readLicenseCode(req);
  if (!code) return apiError(res, 400, 'invalid_request', 'Champ requis : license_key.');
  const machineId = req.body?.machine_id ? String(req.body.machine_id).slice(0, 200) : null;
  const result = await deactivateLicense(code, machineId, { ip: req.apiIp });
  if (!result.ok) {
    const status = result.httpStatus || 409;
    return apiError(res, status, result.reason, failureMessage(result.reason));
  }
  return res.json({
    valid: true,
    status: derivedStatus(result.license),
    released: result.released,
    activations: Number(result.license.activations_count || 0),
    license: { code: result.license.code, product_id: result.license.product_id, expires_at: result.license.expires_at },
  });
});

// GET /v1/licenses/status
router.get('/licenses/status', async (req, res) => {
  const code = readLicenseCode(req);
  if (!code) return apiError(res, 400, 'invalid_request', 'Paramètre requis : license_key.');
  const marker = checkFailures(req.apiIp, code);
  if (marker.blocked) {
    res.set('Retry-After', String(marker.retryAfterSec));
    return apiError(res, 429, 'too_many_failed_attempts', 'Trop de tentatives échouées pour cette licence. Réessayez plus tard.');
  }
  const license = await findLicense(code);
  if (!license) {
    recordFailure(req.apiIp, code);
    return apiError(res, 404, 'license_not_found', failureMessage('license_not_found'));
  }
  clearFailures(req.apiIp, code);
  const product = await productInfo(license.product_id);
  const status = derivedStatus(license);
  const activations = await all('SELECT machine_id, activated_at FROM activations WHERE license_id = ? AND active = 1', [license.id]);
  const machineQuery = req.query.machine_id ? String(req.query.machine_id).slice(0, 200) : null;
  let machine = null;
  if (machineQuery) {
    const row = await get('SELECT machine_id, activated_at, active FROM activations WHERE license_id = ? AND machine_id = ? ORDER BY activated_at DESC LIMIT 1', [license.id, machineQuery]);
    machine = {
      machine_id: machineQuery,
      activated: Boolean(row && row.active),
      activated_at: row?.activated_at || null,
    };
  }
  return res.json({
    valid: status === 'active',
    status,
    ...(machine ? { machine } : {}),
    license: {
      code: license.code,
      product_id: license.product_id,
      product_slug: product?.slug || null,
      product_name: product?.name || null,
      created_at: license.created_at,
      expires_at: license.expires_at,
      last_validated_at: license.last_validated_at,
      max_activations: Number(license.max_activations || 1),
      activations: activations.length,
      activated_machines: activations.map((a) => ({ machine_id: a.machine_id, activated_at: a.activated_at })),
      revoked_at: license.revoked_at,
      revoked_reason: license.revoked_reason,
    },
    error: status === 'active' ? null : { code: status === 'revoked' ? 'license_revoked' : 'license_expired', message: failureMessage(status === 'revoked' ? 'license_revoked' : 'license_expired') },
  });
});

// POST /v1/licenses/revoke
router.post('/licenses/revoke', async (req, res) => {
  const code = readLicenseCode(req);
  if (!code) return apiError(res, 400, 'invalid_request', 'Champ requis : license_key.');
  const reason = String(req.body?.reason || 'Révoquée via API').slice(0, 300);
  const result = await revokeLicense(code, reason, { by: `api_key:${req.apiKey.prefix}`, ip: req.apiIp });
  if (!result.ok) return apiError(res, result.httpStatus || 404, result.reason, failureMessage(result.reason));
  await audit(null, {
    adminId: `api_key:${req.apiKey.id}`,
    adminLabel: `API ${req.apiKey.prefix}`,
    action: 'api.license_revoke',
    targetType: 'license',
    targetId: result.license.id,
    targetLabel: result.license.code,
    oldValue: { status: result.license.status },
    newValue: { status: 'revoked', reason, alreadyRevoked: Boolean(result.already) },
    ip: req.apiIp,
  });
  return res.json({
    valid: true,
    status: 'revoked',
    already_revoked: Boolean(result.already),
    license: { code: result.license.code, revoked_at: new Date().toISOString(), reason },
  });
});

router.get('/health', (_req, res) => res.json({ ok: true, service: 'neptune-fn-api', version: 'v1', time: new Date().toISOString() }));

router.use((_req, res) => apiError(res, 404, 'not_found', 'Endpoint inconnu. Consultez la documentation : /developers'));

function failureMessage(reason) {
  const messages = {
    license_not_found: 'Code de licence inconnu.',
    license_revoked: 'Cette licence a été révoquée.',
    license_expired: 'Cette licence est expirée.',
    machine_mismatch: 'Cette licence est déjà activée sur une autre machine (limite atteinte).',
    activation_limit_reached: 'Le nombre maximal d’activations est atteint.',
    not_activated: 'Aucune activation active à désactiver pour cette licence.',
    machine_id_required: 'Le champ machine_id est requis.',
    invalid_request: 'Requête invalide.',
  };
  return messages[reason] || 'Requête refusée.';
}

export default router;
