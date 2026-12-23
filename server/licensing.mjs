import { all, get, insert, run } from './db.mjs';
import { normalizeCode, nowIso, uid } from './util.mjs';

export function derivedStatus(license) {
  if (!license) return 'unknown';
  if (license.status === 'revoked') return 'revoked';
  if (license.expires_at && new Date(license.expires_at).getTime() <= Date.now()) return 'expired';
  return 'active';
}

export async function findLicense(rawCode) {
  const code = normalizeCode(rawCode);
  if (!code) return null;
  return get('SELECT * FROM licenses WHERE code = ?', [code]);
}

export async function activeActivations(licenseId) {
  return all('SELECT * FROM activations WHERE license_id = ? AND active = 1', [licenseId]);
}

async function logEvent(licenseId, type, detail, machineId = null, ip = null) {
  await insert('license_events', {
    id: uid('lev'),
    license_id: licenseId,
    type,
    detail,
    machine_id: machineId,
    ip,
    created_at: nowIso(),
  });
}

export function publicLicense(license, extra = {}) {
  return {
    code: license.code,
    status: derivedStatus(license),
    expires_at: license.expires_at,
    created_at: license.created_at,
    product_id: license.product_id,
    activated: Boolean(license.machine_id),
    machine_id: license.machine_id,
    max_activations: Number(license.max_activations || 1),
    activations: Number(license.activations_count || 0),
    ...extra,
  };
}

export async function validateLicense(rawCode, { machineId = null, ip = null } = {}) {
  const license = await findLicense(rawCode);
  if (!license) return { valid: false, reason: 'license_not_found', httpStatus: 404 };
  const status = derivedStatus(license);
  if (status === 'revoked') return { valid: false, reason: 'license_revoked', license };
  if (status === 'expired') {
    if (license.status !== 'expired') await run("UPDATE licenses SET status = 'expired' WHERE id = ?", [license.id]);
    return { valid: false, reason: 'license_expired', license };
  }
  if (machineId) {
    const active = await activeActivations(license.id);
    const known = active.find((a) => a.machine_id === machineId);
    if (!known && active.length >= Number(license.max_activations || 1)) {
      return { valid: false, reason: 'machine_mismatch', license };
    }
  }
  await run('UPDATE licenses SET last_validated_at = ? WHERE id = ?', [nowIso(), license.id]);
  await logEvent(license.id, 'validate', machineId ? `Validation depuis ${machineId}` : 'Validation de licence', machineId, ip);
  return { valid: true, license: { ...license, last_validated_at: nowIso() } };
}

export async function activateLicense(rawCode, machineId, { ip = null } = {}) {
  if (!machineId) return { ok: false, reason: 'machine_id_required' };
  const license = await findLicense(rawCode);
  if (!license) return { ok: false, reason: 'license_not_found', httpStatus: 404 };
  const status = derivedStatus(license);
  if (status === 'revoked') return { ok: false, reason: 'license_revoked', license };
  if (status === 'expired') return { ok: false, reason: 'license_expired', license };

  const active = await activeActivations(license.id);
  if (active.find((a) => a.machine_id === machineId)) {
    await logEvent(license.id, 'activate', `Réactivation idempotente sur ${machineId}`, machineId, ip);
    return { ok: true, already: true, license };
  }
  const max = Number(license.max_activations || 1);
  if (active.length >= max) {
    return { ok: false, reason: 'activation_limit_reached', license, details: { machine_id: machineId, max_activations: max } };
  }
  await insert('activations', {
    id: uid('act'),
    license_id: license.id,
    machine_id: machineId,
    active: 1,
    activated_at: nowIso(),
    deactivated_at: null,
    ip,
  });
  const count = active.length + 1;
  await run('UPDATE licenses SET machine_id = COALESCE(machine_id, ?), activations_count = ? WHERE id = ?', [machineId, count, license.id]);
  await logEvent(license.id, 'activate', `Activation sur ${machineId}`, machineId, ip);
  return { ok: true, already: false, license: { ...license, machine_id: license.machine_id || machineId, activations_count: count } };
}

export async function deactivateLicense(rawCode, machineId, { ip = null } = {}) {
  const license = await findLicense(rawCode);
  if (!license) return { ok: false, reason: 'license_not_found', httpStatus: 404 };
  const rows = await all('SELECT * FROM activations WHERE license_id = ? AND active = 1', [license.id]);
  const targets = machineId ? rows.filter((r) => r.machine_id === machineId) : rows;
  if (targets.length === 0) return { ok: false, reason: 'not_activated', license };
  const stamp = nowIso();
  for (const target of targets) {
    await run('UPDATE activations SET active = 0, deactivated_at = ? WHERE id = ?', [stamp, target.id]);
  }
  const remaining = rows.length - targets.length;
  await run('UPDATE licenses SET activations_count = ?, machine_id = ? WHERE id = ?', [
    remaining,
    remaining === 0 ? null : license.machine_id,
    license.id,
  ]);
  await logEvent(license.id, 'deactivate', machineId ? `Désactivation de ${machineId}` : 'Désactivation de tous les appareils', machineId, ip);
  return { ok: true, released: targets.length, license: { ...license, activations_count: remaining } };
}

export async function revokeLicense(rawCode, reason, { by = 'api', ip = null } = {}) {
  const license = await findLicense(rawCode);
  if (!license) return { ok: false, reason: 'license_not_found', httpStatus: 404 };
  if (license.status === 'revoked') return { ok: true, already: true, license };
  const stamp = nowIso();
  await run("UPDATE licenses SET status = 'revoked', revoked_at = ?, revoked_reason = ? WHERE id = ?", [stamp, reason || null, license.id]);
  await run('UPDATE activations SET active = 0, deactivated_at = ? WHERE license_id = ? AND active = 1', [stamp, license.id]);
  await run('UPDATE licenses SET activations_count = 0, machine_id = NULL WHERE id = ?', [license.id]);
  await logEvent(license.id, 'revoke', `Révocation par ${by}${reason ? ` — ${reason}` : ''}`, null, ip);
  return { ok: true, already: false, license: { ...license, status: 'revoked' } };
}

export async function licenseHistory(licenseId, limit = 50) {
  return all('SELECT * FROM license_events WHERE license_id = ? ORDER BY created_at DESC LIMIT ?', [licenseId, limit]);
}

export async function resetActivations(licenseId) {
  const stamp = nowIso();
  await run('UPDATE activations SET active = 0, deactivated_at = ? WHERE license_id = ? AND active = 1', [stamp, licenseId]);
  await run('UPDATE licenses SET activations_count = 0, machine_id = NULL WHERE id = ?', [licenseId]);
  await logEvent(licenseId, 'reset', 'Activations réinitialisées par le staff', null, null);
}
