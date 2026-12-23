import { insert } from './db.mjs';
import { nowIso, uid, jsonSafe, clientIp } from './util.mjs';

/**
 * Enregistre toute action administrative : responsable, action, date,
 * utilisateur concerné, ancienne et nouvelle valeur.
 */
export async function audit(ctx, entry) {
  const adminId = ctx?.user?.id || entry.adminId || 'system';
  const adminLabel =
    ctx?.staff?.role
      ? `${ctx.user.display_name || ctx.user.username || ctx.user.email || 'Admin'} (${ctx.staff.role})`
      : entry.adminLabel || 'Système';

  return insert('admin_logs', {
    id: uid('log'),
    admin_id: adminId,
    admin_label: adminLabel,
    action: entry.action,
    target_type: entry.targetType || null,
    target_id: entry.targetId || null,
    target_label: entry.targetLabel || null,
    old_value: jsonSafe(entry.oldValue),
    new_value: jsonSafe(entry.newValue),
    ip: entry.ip || null,
    created_at: nowIso(),
  });
}

export function auditIp(req) {
  return clientIp(req);
}
