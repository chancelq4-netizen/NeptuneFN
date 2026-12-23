import express from 'express';
import { all, get, insert, run, getSetting, setSetting } from '../db.mjs';
import { env, stripeFlags, discordFlags, simulatedPaymentsEnabled } from '../env.mjs';
import { asyncRoute, fail, ok } from '../http.mjs';
import { nowIso, uid, clientIp, randomToken } from '../util.mjs';
import { requireAuth, requirePermission, ownerSetupAvailable, publicBaseUrl } from '../auth.mjs';
import { audit } from '../audit.mjs';
import { can, canAssignRole, canManageRole, permissionsForRole, rolePermissionsSummary, ROLES, ROLE_RANK, ROLE_LABELS } from '../rbac.mjs';
import { discordWebhook } from '../notify.mjs';
import { apiKeySecret, encryptSecret, sha256 } from '../util.mjs';
import { notifyUser } from '../notify.mjs';

const router = express.Router();
router.use(requireAuth);
router.use((req, res, next) => {
  if (!req.ctx.staff) return fail(res, 403, 'staff_only', 'Accès réservé au personnel.');
  if (req.ctx.user.banned) return fail(res, 403, 'banned', 'Compte banni.');
  if (req.ctx.suspended) return fail(res, 403, 'suspended', 'Permissions suspendues.');
  return next();
});

const ONLINE_WINDOW_MS = 3 * 60_000;
const isOnline = (lastSeen) => Boolean(lastSeen) && Date.now() - new Date(lastSeen).getTime() < ONLINE_WINDOW_MS;

function requireConfirm(req, res) {
  if (req.body?.confirm !== true) {
    fail(res, 428, 'confirmation_required', 'Opération sensible : confirmation explicite requise (confirm: true).');
    return false;
  }
  return true;
}

// ---------- Contexte administrateur ----------
router.get(
  '/me',
  asyncRoute(async (req, res) => {
    ok(res, {
      user: safeUser(req.ctx.user),
      role: req.ctx.role,
      roleLabel: ROLE_LABELS[req.ctx.role],
      suspended: req.ctx.suspended,
      permissions: permissionsForRole(req.ctx.role),
      roles: ROLES.map((r) => ({ role: r, label: ROLE_LABELS[r], rank: ROLE_RANK[r] })),
    });
  }),
);

export function safeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    discordId: user.discord_id,
    username: user.username,
    displayName: user.display_name,
    avatar: user.avatar,
    email: user.email,
    createdAt: user.created_at,
    lastLoginAt: user.last_login_at,
    lastSeenAt: user.last_seen_at,
    banned: Boolean(user.banned),
    banReason: user.ban_reason,
  };
}

// ---------- Dashboard & statistiques ----------
router.get(
  '/dashboard',
  requirePermission('dashboard.view'),
  asyncRoute(async (req, res) => {
    const [users, orders, revenue, openTickets, activeLicenses, staffCount, apiCalls, pendingTickets] = await Promise.all([
      get('SELECT COUNT(*) AS n FROM users'),
      get("SELECT COUNT(*) AS n FROM orders WHERE status = 'paid'"),
      get("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM orders WHERE status = 'paid'"),
      get("SELECT COUNT(*) AS n FROM tickets WHERE status IN ('open','pending','in_progress')"),
      get("SELECT COUNT(*) AS n FROM licenses WHERE status = 'active'"),
      get('SELECT COUNT(*) AS n FROM staff'),
      get('SELECT COUNT(*) AS n FROM api_calls WHERE created_at >= ?', [new Date(Date.now() - 86400_000).toISOString()]),
      get("SELECT COUNT(*) AS n FROM tickets WHERE status = 'open' AND assigned_to IS NULL"),
    ]);
    const recentTickets = await all(
      `SELECT t.id, t.ref, t.subject, t.status, t.priority, t.category, t.created_at, u.display_name
       FROM tickets t LEFT JOIN users u ON u.id = t.user_id ORDER BY t.updated_at DESC LIMIT 6`,
    );
    const recentOrders = await all(
      `SELECT o.id, o.ref, o.status, o.amount_cents, o.currency, o.created_at, u.display_name, p.name AS product_name
       FROM orders o LEFT JOIN users u ON u.id = o.user_id LEFT JOIN products p ON p.id = o.product_id
       ORDER BY o.created_at DESC LIMIT 6`,
    );
    ok(res, {
      counts: {
        users: Number(users?.n || 0),
        orders: Number(orders?.n || 0),
        revenueCents: Number(revenue?.s || 0),
        openTickets: Number(openTickets?.n || 0),
        unassignedTickets: Number(pendingTickets?.n || 0),
        activeLicenses: Number(activeLicenses?.n || 0),
        staff: Number(staffCount?.n || 0),
        apiCalls24h: Number(apiCalls?.n || 0),
      },
      recentTickets,
      recentOrders,
      integrations: { stripe: stripeFlags(), discord: discordFlags(), simulatedPayments: simulatedPaymentsEnabled() },
    });
  }),
);

router.get(
  '/statistics',
  requirePermission('statistics.view'),
  asyncRoute(async (req, res) => {
    const since = new Date(Date.now() - 13 * 86400_000).toISOString().slice(0, 10);
    const revenueByDay = await all(
      "SELECT SUBSTR(paid_at, 1, 10) AS day, COUNT(*) AS orders, COALESCE(SUM(amount_cents), 0) AS cents FROM orders WHERE status = 'paid' AND paid_at IS NOT NULL AND SUBSTR(paid_at, 1, 10) >= ? GROUP BY SUBSTR(paid_at, 1, 10) ORDER BY day",
      [since],
    );
    const topProducts = await all(
      `SELECT p.id, p.name, COUNT(o.id) AS sold, COALESCE(SUM(o.amount_cents), 0) AS cents
       FROM orders o JOIN products p ON p.id = o.product_id
       WHERE o.status = 'paid' GROUP BY p.id, p.name ORDER BY cents DESC LIMIT 8`,
    );
    const ticketsByStatus = await all('SELECT status, COUNT(*) AS n FROM tickets GROUP BY status');
    const ticketsByCategory = await all('SELECT category, COUNT(*) AS n FROM tickets GROUP BY category');
    const licensesByStatus = await all('SELECT status, COUNT(*) AS n FROM licenses GROUP BY status');
    const apiByEndpoint = await all(
      'SELECT method, path, COUNT(*) AS calls, SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) AS errors FROM api_calls GROUP BY method, path ORDER BY calls DESC LIMIT 12',
    );
    const users = await get('SELECT COUNT(*) AS n FROM users');
    const newUsers7d = await get('SELECT COUNT(*) AS n FROM users WHERE created_at >= ?', [new Date(Date.now() - 7 * 86400_000).toISOString()]);
    const revenue14 = revenueByDay.reduce((acc, row) => acc + Number(row.cents || 0), 0);
    ok(res, {
      revenueByDay: revenueByDay.map((r) => ({ day: r.day, orders: Number(r.orders), cents: Number(r.cents) })),
      topProducts: topProducts.map((r) => ({ id: r.id, name: r.name, sold: Number(r.sold), cents: Number(r.cents) })),
      ticketsByStatus: ticketsByStatus.map((r) => ({ status: r.status, count: Number(r.n) })),
      ticketsByCategory: ticketsByCategory.map((r) => ({ category: r.category, count: Number(r.n) })),
      licensesByStatus: licensesByStatus.map((r) => ({ status: r.status, count: Number(r.n) })),
      apiByEndpoint: apiByEndpoint.map((r) => ({ method: r.method, path: r.path, calls: Number(r.calls), errors: Number(r.errors || 0) })),
      totals: { users: Number(users?.n || 0), newUsers7d: Number(newUsers7d?.n || 0), revenue14dCents: revenue14 },
    });
  }),
);

router.get('/roles', requirePermission('dashboard.view'), asyncRoute(async (_req, res) => ok(res, { roles: rolePermissionsSummary() })));

// ---------- Utilisateurs ----------
router.get(
  '/users',
  requirePermission('users.view'),
  asyncRoute(async (req, res) => {
    const search = String(req.query.search || '').trim().toLowerCase();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));
    let rows;
    if (search) {
      const like = `%${search}%`;
      rows = await all(
        `SELECT u.*, (SELECT COUNT(*) FROM licenses l WHERE l.user_id = u.id) AS license_count,
                (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.status = 'paid') AS order_count,
                s.role AS staff_role, s.suspended AS staff_suspended
         FROM users u LEFT JOIN staff s ON s.user_id = u.id
         WHERE LOWER(COALESCE(u.display_name,'')) LIKE ? OR LOWER(COALESCE(u.username,'')) LIKE ?
            OR LOWER(COALESCE(u.discord_id,'')) LIKE ? OR LOWER(COALESCE(u.email,'')) LIKE ?
         ORDER BY u.created_at DESC LIMIT ?`,
        [like, like, like, like, limit],
      );
    } else {
      rows = await all(
        `SELECT u.*, (SELECT COUNT(*) FROM licenses l WHERE l.user_id = u.id) AS license_count,
                (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.status = 'paid') AS order_count,
                s.role AS staff_role, s.suspended AS staff_suspended
         FROM users u LEFT JOIN staff s ON s.user_id = u.id
         ORDER BY u.created_at DESC LIMIT ?`,
        [limit],
      );
    }
    ok(res, {
      users: rows.map((u) => ({
        ...safeUser(u),
        licenseCount: Number(u.license_count || 0),
        orderCount: Number(u.order_count || 0),
        staffRole: u.staff_role || null,
        staffSuspended: Boolean(u.staff_suspended),
        online: isOnline(u.last_seen_at),
      })),
    });
  }),
);

router.get(
  '/users/:id',
  requirePermission('users.view'),
  asyncRoute(async (req, res) => {
    const user = await get('SELECT * FROM users WHERE id = ?', [req.params.id]);
    if (!user) return fail(res, 404, 'not_found', 'Utilisateur introuvable.');
    const [licenses, orders, tickets, staffRow] = await Promise.all([
      all('SELECT l.*, p.name AS product_name FROM licenses l LEFT JOIN products p ON p.id = l.product_id WHERE l.user_id = ? ORDER BY l.created_at DESC', [user.id]),
      all('SELECT o.*, p.name AS product_name FROM orders o LEFT JOIN products p ON p.id = o.product_id WHERE o.user_id = ? ORDER BY o.created_at DESC', [user.id]),
      all('SELECT id, ref, subject, status, priority, category, created_at FROM tickets WHERE user_id = ? ORDER BY updated_at DESC LIMIT 20', [user.id]),
      get('SELECT * FROM staff WHERE user_id = ?', [user.id]),
    ]);
    ok(res, { user: safeUser(user), licenses, orders, tickets, staff: staffRow || null });
  }),
);

// ---------- Bannissements ----------
router.post(
  '/users/:id/ban',
  requirePermission('users.ban'),
  asyncRoute(async (req, res) => {
    if (!requireConfirm(req, res)) return;
    const user = await get('SELECT * FROM users WHERE id = ?', [req.params.id]);
    if (!user) return fail(res, 404, 'not_found', 'Utilisateur introuvable.');
    const targetStaff = await get('SELECT * FROM staff WHERE user_id = ?', [user.id]);
    if (targetStaff && !canManageRole(req.ctx.role, targetStaff.role)) {
      return fail(res, 403, 'forbidden', 'Vous ne pouvez pas bannir un membre de rang supérieur ou égal.');
    }
    if (user.id === req.ctx.user.id) return fail(res, 400, 'self_action', 'Action impossible sur votre propre compte.');
    const reason = String(req.body?.reason || 'Non précisée').slice(0, 400);
    const days = req.body?.durationDays ? Math.max(1, Math.min(3650, Number(req.body.durationDays))) : null;
    const expiresAt = days ? new Date(Date.now() + days * 86400_000).toISOString() : null;
    const stamp = nowIso();
    await run('UPDATE users SET banned = 1, ban_reason = ? WHERE id = ?', [reason, user.id]);
    await insert('bans', {
      id: uid('ban'),
      user_id: user.id,
      user_label: user.display_name || user.username || user.discord_id || user.id,
      reason,
      expires_at: expiresAt,
      active: 1,
      banned_by: req.ctx.user.id,
      created_at: stamp,
    });
    await run('DELETE FROM sessions WHERE user_id = ?', [user.id]);
    await audit(req.ctx, {
      action: 'user.ban',
      targetType: 'user',
      targetId: user.id,
      targetLabel: user.display_name || user.username,
      oldValue: { banned: Boolean(user.banned), reason: user.ban_reason },
      newValue: { banned: true, reason, expiresAt },
      ip: clientIp(req),
    });
    ok(res, {});
  }),
);

router.post(
  '/users/:id/unban',
  requirePermission('users.ban'),
  asyncRoute(async (req, res) => {
    if (!requireConfirm(req, res)) return;
    const user = await get('SELECT * FROM users WHERE id = ?', [req.params.id]);
    if (!user) return fail(res, 404, 'not_found', 'Utilisateur introuvable.');
    await run('UPDATE users SET banned = 0, ban_reason = NULL WHERE id = ?', [user.id]);
    await run('UPDATE bans SET active = 0 WHERE user_id = ? AND active = 1', [user.id]);
    await notifyUser(user.id, { kind: 'account', title: 'Votre compte a été débanni', body: 'Vous pouvez de nouveau accéder à NEPTUNE FN.' });
    await audit(req.ctx, {
      action: 'user.unban',
      targetType: 'user',
      targetId: user.id,
      targetLabel: user.display_name || user.username,
      oldValue: { banned: true, reason: user.ban_reason },
      newValue: { banned: false },
      ip: clientIp(req),
    });
    ok(res, {});
  }),
);

router.get(
  '/bans',
  requirePermission('bans.view'),
  asyncRoute(async (_req, res) => {
    const rows = await all(
      `SELECT b.*, u.display_name, u.username, u.discord_id FROM bans b LEFT JOIN users u ON u.id = b.user_id
       ORDER BY b.created_at DESC LIMIT 200`,
    );
    ok(res, { bans: rows });
  }),
);

router.post(
  '/bans/:id/lift',
  requirePermission('bans.manage'),
  asyncRoute(async (req, res) => {
    if (!requireConfirm(req, res)) return;
    const ban = await get('SELECT * FROM bans WHERE id = ?', [req.params.id]);
    if (!ban) return fail(res, 404, 'not_found', 'Bannissement introuvable.');
    await run('UPDATE bans SET active = 0 WHERE id = ?', [ban.id]);
    await run('UPDATE users SET banned = 0, ban_reason = NULL WHERE id = ?', [ban.user_id]);
    await audit(req.ctx, {
      action: 'ban.lift',
      targetType: 'user',
      targetId: ban.user_id,
      targetLabel: ban.user_label,
      oldValue: { activeBan: ban.id, reason: ban.reason },
      newValue: { activeBan: null },
      ip: clientIp(req),
    });
    ok(res, {});
  }),
);

// ---------- ADMIN TEAM (RBAC) ----------
router.get(
  '/team',
  requirePermission('team.view'),
  asyncRoute(async (_req, res) => {
    const rows = await all(
      `SELECT s.*, u.discord_id, u.username, u.display_name, u.avatar, u.email, u.last_seen_at, u.banned,
              (SELECT COUNT(*) FROM tickets t WHERE t.assigned_to = s.user_id AND t.status IN ('resolved','closed')) AS tickets_resolved,
              (SELECT COUNT(*) FROM ticket_messages m WHERE m.author_id = s.user_id AND m.kind IN ('staff','internal_note')) AS staff_messages
       FROM staff s JOIN users u ON u.id = s.user_id
       ORDER BY CASE s.role WHEN 'owner' THEN 4 WHEN 'co-owner' THEN 3 WHEN 'staff' THEN 2 ELSE 1 END DESC, s.added_at ASC`,
    );
    ok(res, {
      team: rows.map((r) => ({
        userId: r.user_id,
        discordId: r.discord_id,
        username: r.username,
        displayName: r.display_name,
        avatar: r.avatar,
        email: r.email,
        role: r.role,
        roleLabel: ROLE_LABELS[r.role] || r.role,
        suspended: Boolean(r.suspended),
        addedAt: r.added_at,
        addedBy: r.added_by,
        ticketsHandled: Number(r.tickets_resolved || 0),
        staffMessages: Number(r.staff_messages || 0),
        lastActivityAt: r.last_activity_at || r.last_seen_at,
        online: isOnline(r.last_activity_at || r.last_seen_at),
        notes: r.notes || null,
        you: r.user_id === _req.ctx.user.id,
        manageable: r.user_id !== _req.ctx.user.id && canManageRole(_req.ctx.role, r.role),
      })),
      roles: ROLES.map((r) => ({ role: r, label: ROLE_LABELS[r], rank: ROLE_RANK[r], assignable: canAssignRole(_req.ctx.role, r) })),
    });
  }),
);

router.post(
  '/team',
  requirePermission('team.manage'),
  asyncRoute(async (req, res) => {
    const discordId = String(req.body?.discordId || '').trim();
    const role = String(req.body?.role || '').trim().toLowerCase();
    if (!/^\d{5,32}$/.test(discordId)) return fail(res, 400, 'invalid_discord_id', 'Identifiant Discord invalide (chiffres uniquement).');
    if (!ROLES.includes(role)) return fail(res, 400, 'invalid_role', 'Rôle inconnu.');
    if (!canAssignRole(req.ctx.role, role)) return fail(res, 403, 'forbidden', 'Vous ne pouvez pas attribuer ce rôle.');
    const existingStaffUser = await get(
      'SELECT u.id FROM users u JOIN staff s ON s.user_id = u.id WHERE u.discord_id = ?',
      [discordId],
    );
    if (existingStaffUser) return fail(res, 409, 'already_staff', 'Ce membre fait déjà partie du staff.');

    // Un utilisateur ayant déjà joué peut être promu directement, sinon on crée sa fiche.
    let user = await get('SELECT * FROM users WHERE discord_id = ?', [discordId]);
    if (!user) {
      user = {
        id: uid('usr'),
        discord_id: discordId,
        username: `discord_${discordId.slice(-6)}`,
        display_name: null,
        avatar: null,
        email: null,
        created_at: nowIso(),
        last_login_at: null,
        last_seen_at: null,
        banned: 0,
        ban_reason: null,
      };
      await insert('users', user);
    }
    if (user.id === req.ctx.user.id) return fail(res, 400, 'self_action', 'Impossible de modifier votre propre rôle.');

    await insert('staff', {
      user_id: user.id,
      role,
      suspended: 0,
      added_at: nowIso(),
      added_by: req.ctx.user.id,
      tickets_handled: 0,
      last_activity_at: null,
      notes: req.body?.notes ? String(req.body.notes).slice(0, 500) : null,
    });

    await audit(req.ctx, {
      action: 'team.add',
      targetType: 'user',
      targetId: user.id,
      targetLabel: `Discord ${discordId}`,
      oldValue: { staff: null },
      newValue: { staff: role },
      ip: clientIp(req),
    });
    try {
      const { debounce } = { debounce: null };
      void debounce;
      const { discordWebhook: hook } = await import('../notify.mjs');
      await hook(`🛡️ **${req.ctx.user.display_name || req.ctx.user.username}** a ajouté <@${discordId}> au staff NEPTUNE FN avec le rôle **${ROLE_LABELS[role]}**.`);
    } catch {}
    ok(res, { userId: user.id, role }, 201);
  }),
);

router.patch(
  '/team/:id',
  requirePermission('team.manage'),
  asyncRoute(async (req, res) => {
    const targetUserId = req.params.id;
    const target = await get('SELECT * FROM staff WHERE user_id = ?', [targetUserId]);
    if (!target) return fail(res, 404, 'not_found', 'Membre introuvable.');
    if (targetUserId === req.ctx.user.id) return fail(res, 403, 'self_action', 'Vous ne pouvez pas modifier vos propres permissions.');
    if (!canManageRole(req.ctx.role, target.role)) return fail(res, 403, 'forbidden', 'Rang insuffisant pour modifier ce membre.');

    const nextRole = req.body?.role ? String(req.body.role).toLowerCase() : null;
    const notes = req.body?.notes !== undefined ? String(req.body.notes).slice(0, 500) : undefined;
    if (nextRole && !ROLES.includes(nextRole)) return fail(res, 400, 'invalid_role', 'Rôle inconnu.');
    if (nextRole && nextRole !== target.role && !requireConfirm(req, res)) return;
    if (nextRole && nextRole !== target.role && !canAssignRole(req.ctx.role, nextRole)) {
      return fail(res, 403, 'forbidden', 'Vous ne pouvez pas attribuer ce rôle.');
    }

    // Un membre ne peut jamais se désassigner lui-même ses droits : déjà bloqué ci-dessus.
    const roleChanged = Boolean(nextRole && nextRole !== target.role);
    if (roleChanged && target.role === 'owner' && req.ctx.role !== 'owner') {
      return fail(res, 403, 'owner_protected', 'Les Owners sont protégés : seul un OWNER peut les modifier.');
    }
    if (roleChanged && target.role === 'owner') {
      const owners = await get("SELECT COUNT(*) AS n FROM staff WHERE role = 'owner'");
      if (Number(owners?.n || 0) <= 1) return fail(res, 409, 'last_owner', 'Le dernier OWNER ne peut pas être rétrogradé.');
    }

    await run('UPDATE staff SET role = ?, notes = COALESCE(?, notes) WHERE user_id = ?', [
      nextRole || target.role,
      notes === undefined ? null : notes,
      targetUserId,
    ]);
    if (roleChanged) {
      await notifyUser(targetUserId, {
        kind: 'team',
        title: 'Votre rôle NEPTUNE FN a été modifié',
        body: `Nouveau rôle : ${ROLE_LABELS[nextRole] || nextRole}`,
      });
    }
    await audit(req.ctx, {
      action: roleChanged ? 'team.role_change' : 'team.update',
      targetType: 'user',
      targetId: targetUserId,
      targetLabel: targetUserId,
      oldValue: { role: target.role, notes: target.notes || null },
      newValue: { role: nextRole || target.role, notes: notes === undefined ? target.notes || null : notes },
      ip: clientIp(req),
    });
    ok(res, { role: nextRole || target.role });
  }),
);

router.post(
  '/team/:id/suspend',
  requirePermission('team.manage'),
  asyncRoute(async (req, res) => {
    const targetUserId = req.params.id;
    const target = await get('SELECT * FROM staff WHERE user_id = ?', [targetUserId]);
    if (!target) return fail(res, 404, 'not_found', 'Membre introuvable.');
    if (targetUserId === req.ctx.user.id) return fail(res, 403, 'self_action', 'Vous ne pouvez pas vous suspendre vous-même.');
    if (!canManageRole(req.ctx.role, target.role)) return fail(res, 403, 'forbidden', 'Rang insuffisant pour modifier ce membre.');
    if (target.role === 'owner') return fail(res, 403, 'owner_protected', 'Les Owners ne peuvent pas être suspendus.');
    if (!requireConfirm(req, res)) return;
    const suspended = req.body?.suspended === false ? 0 : 1;
    await run('UPDATE staff SET suspended = ? WHERE user_id = ?', [suspended, targetUserId]);
    await run('DELETE FROM sessions WHERE user_id = ?', [targetUserId]);
    await audit(req.ctx, {
      action: suspended ? 'team.suspend' : 'team.restore',
      targetType: 'user',
      targetId: targetUserId,
      targetLabel: targetUserId,
      oldValue: { suspended: Boolean(target.suspended) },
      newValue: { suspended: Boolean(suspended) },
      ip: clientIp(req),
    });
    ok(res, { suspended: Boolean(suspended) });
  }),
);

router.delete(
  '/team/:id',
  requirePermission('team.manage'),
  asyncRoute(async (req, res) => {
    const targetUserId = req.params.id;
    const target = await get('SELECT * FROM staff WHERE user_id = ?', [targetUserId]);
    if (!target) return fail(res, 404, 'not_found', 'Membre introuvable.');
    if (targetUserId === req.ctx.user.id) return fail(res, 403, 'self_action', 'Vous ne pouvez pas vous retirer vous-même.');
    if (!canManageRole(req.ctx.role, target.role)) return fail(res, 403, 'forbidden', 'Rang insuffisant pour retirer ce membre.');
    if (target.role === 'owner') {
      if (req.ctx.role !== 'owner') return fail(res, 403, 'owner_protected', 'Les Owners sont protégés.');
      const owners = await get("SELECT COUNT(*) AS n FROM staff WHERE role = 'owner'");
      if (Number(owners?.n || 0) <= 1) return fail(res, 409, 'last_owner', 'Le dernier OWNER ne peut pas être retiré.');
    }
    if (!requireConfirm(req, res)) return;
    await run('DELETE FROM staff WHERE user_id = ?', [targetUserId]);
    await run('UPDATE tickets SET assigned_to = NULL WHERE assigned_to = ?', [targetUserId]);
    await audit(req.ctx, {
      action: 'team.remove',
      targetType: 'user',
      targetId: targetUserId,
      targetLabel: targetUserId,
      oldValue: { staff: target.role },
      newValue: { staff: null },
      ip: clientIp(req),
    });
    ok(res, {});
  }),
);

router.get(
  '/team/:id/activity',
  requirePermission('team.view'),
  asyncRoute(async (req, res) => {
    const staffRow = await get('SELECT * FROM staff WHERE user_id = ?', [req.params.id]);
    if (!staffRow) return fail(res, 404, 'not_found', 'Membre introuvable.');
    const logs = await all(
      'SELECT id, action, target_type, target_id, target_label, old_value, new_value, created_at FROM admin_logs WHERE admin_id = ? ORDER BY created_at DESC LIMIT 100',
      [req.params.id],
    );
    const tickets = await all(
      "SELECT id, ref, subject, status, priority, created_at, updated_at FROM tickets WHERE assigned_to = ? ORDER BY updated_at DESC LIMIT 50",
      [req.params.id],
    );
    ok(res, { staff: staffRow, logs, tickets });
  }),
);

// ---------- Journal administratif ----------
router.get(
  '/logs',
  requirePermission('logs.view'),
  asyncRoute(async (req, res) => {
    const limit = Math.min(300, Math.max(1, Number(req.query.limit || 120)));
    const filters = [];
    const params = [];
    if (req.query.action) {
      filters.push('action LIKE ?');
      params.push(`%${String(req.query.action)}%`);
    }
    if (req.query.admin) {
      filters.push('admin_id = ?');
      params.push(String(req.query.admin));
    }
    if (req.query.search) {
      filters.push("(LOWER(COALESCE(target_label,'')) LIKE ? OR LOWER(COALESCE(action,'')) LIKE ? OR LOWER(COALESCE(admin_label,'')) LIKE ?)");
      const like = `%${String(req.query.search).toLowerCase()}%`;
      params.push(like, like, like);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const rows = await all(`SELECT * FROM admin_logs ${where} ORDER BY created_at DESC LIMIT ${limit}`, params);
    ok(res, { logs: rows });
  }),
);

// ---------- Réglages ----------
router.get(
  '/settings',
  requirePermission('settings.view'),
  asyncRoute(async (req, res) => {
    const [site, categories, apiSettings, maintenance, maintenanceLog] = await Promise.all([
      getSetting('site_settings', {}),
      getSetting('shop_categories', []),
      getSetting('api_settings', {}),
      getSetting('maintenance', { enabled: false, message: '', until: null }),
      all("SELECT * FROM admin_logs WHERE action LIKE 'settings.%' OR action LIKE 'maintenance.%' ORDER BY created_at DESC LIMIT 20"),
    ]);
    const daily = await get("SELECT COUNT(*) AS n FROM api_calls WHERE created_at >= ?", [new Date(Date.now() - 86400_000).toISOString()]);
    ok(res, {
      site,
      categories,
      apiSettings: { ...apiSettings, baseUrl: publicBaseUrl(req) + '/v1' },
      maintenance,
      maintenanceLog,
      integrations: {
        stripe: stripeFlags(),
        discord: discordFlags(),
        simulatedPayments: simulatedPaymentsEnabled(),
        databasePersistent: Boolean(process.env.DATABASE_URL),
      },
      owner: { email: env.ownerEmail, setupAvailable: await ownerSetupAvailable(), webhookCalls24h: Number(daily?.n || 0) },
      permissions: { canManageSensitive: can(req.ctx.role, 'settings.manage'), canManageMaintenance: can(req.ctx.role, 'maintenance.manage') },
    });
  }),
);

router.put(
  '/settings/site',
  requirePermission('settings.manage'),
  asyncRoute(async (req, res) => {
    const before = (await getSetting('site_settings', {})) || {};
    const allowed = ['shopName', 'tagline', 'discordInvite', 'currency', 'supportEmail', 'legalNotice'];
    const next = { ...before };
    for (const key of allowed) if (req.body?.[key] !== undefined) next[key] = String(req.body[key]).slice(0, 2000);
    await setSetting('site_settings', next, req.ctx.user.id);
    await audit(req.ctx, {
      action: 'settings.update',
      targetType: 'settings',
      targetLabel: 'site_settings',
      oldValue: before,
      newValue: next,
      ip: clientIp(req),
    });
    ok(res, { site: next });
  }),
);

router.put(
  '/settings/categories',
  requirePermission('products.manage'),
  asyncRoute(async (req, res) => {
    const list = Array.isArray(req.body?.categories) ? req.body.categories : [];
    const cleaned = list
      .filter((c) => c && c.label)
      .map((c) => ({
        id: String(c.id || c.label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40),
        label: String(c.label).slice(0, 80),
        description: String(c.description || '').slice(0, 200),
      }));
    if (cleaned.length === 0) return fail(res, 400, 'invalid_categories', 'Au moins une catégorie est requise.');
    const before = await getSetting('shop_categories', []);
    await setSetting('shop_categories', cleaned, req.ctx.user.id);
    await audit(req.ctx, { action: 'settings.categories', targetType: 'settings', targetLabel: 'shop_categories', oldValue: before, newValue: cleaned, ip: clientIp(req) });
    ok(res, { categories: cleaned });
  }),
);

router.put(
  '/settings/api',
  requirePermission('api.manage'),
  asyncRoute(async (req, res) => {
    const before = (await getSetting('api_settings', {})) || {};
    const next = { ...before };
    if (req.body?.publicBaseUrl !== undefined) next.publicBaseUrl = String(req.body.publicBaseUrl).replace(/\/$/, '').slice(0, 200);
    if (req.body?.rateLimitPerMinute !== undefined) next.rateLimitPerMinute = Math.max(10, Math.min(1200, Number(req.body.rateLimitPerMinute) || 120));
    if (req.body?.defaultMaxActivations !== undefined) next.defaultMaxActivations = Math.max(1, Math.min(20, Number(req.body.defaultMaxActivations) || 1));
    if (req.body?.allowRevokeFromApi !== undefined) next.allowRevokeFromApi = Boolean(req.body.allowRevokeFromApi);
    await setSetting('api_settings', next, req.ctx.user.id);
    await audit(req.ctx, { action: 'settings.api', targetType: 'settings', targetLabel: 'api_settings', oldValue: before, newValue: next, ip: clientIp(req) });
    ok(res, { apiSettings: next });
  }),
);

// ---------- Maintenance ----------
router.get(
  '/maintenance',
  requirePermission('maintenance.view'),
  asyncRoute(async (_req, res) => {
    ok(res, { maintenance: await getSetting('maintenance', { enabled: false, message: '', until: null }) });
  }),
);

router.put(
  '/maintenance',
  requirePermission('maintenance.manage'),
  asyncRoute(async (req, res) => {
    const before = (await getSetting('maintenance', { enabled: false, message: '', until: null })) || {};
    if (req.body?.enabled === true && !requireConfirm(req, res)) return;
    const next = {
      enabled: req.body?.enabled === undefined ? Boolean(before.enabled) : Boolean(req.body.enabled),
      message: req.body?.message !== undefined ? String(req.body.message).slice(0, 500) : before.message || '',
      until: req.body?.until !== undefined ? (req.body.until ? String(req.body.until).slice(0, 40) : null) : before.until || null,
    };
    await setSetting('maintenance', next, req.ctx.user.id);
    await audit(req.ctx, { action: 'maintenance.update', targetType: 'settings', targetLabel: 'maintenance', oldValue: before, newValue: next, ip: clientIp(req) });
    ok(res, { maintenance: next });
  }),
);

// ---------- Notifications ----------
router.get(
  '/notifications',
  requirePermission('notifications.view'),
  asyncRoute(async (req, res) => {
    const mine = await all('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', [req.ctx.user.id]);
    ok(res, { notifications: mine });
  }),
);

router.post(
  '/notifications/broadcast',
  requirePermission('notifications.manage'),
  asyncRoute(async (req, res) => {
    const { audience = 'all', role = null, title, body = null, link = null, discord = false } = req.body || {};
    if (!title || String(title).trim().length < 3) return fail(res, 400, 'invalid_title', 'Titre requis (3 caractères minimum).');
    if (!requireConfirm(req, res)) return;
    let recipients = [];
    if (audience === 'all') recipients = await all('SELECT id FROM users');
    else if (audience === 'customers') recipients = await all('SELECT DISTINCT user_id AS id FROM orders WHERE status = ?', ['paid']);
    else if (audience === 'staff') recipients = await all('SELECT user_id AS id FROM staff');
    else if (audience === 'role') {
      if (!ROLES.includes(role)) return fail(res, 400, 'invalid_role', 'Rôle inconnu.');
      recipients = await all('SELECT user_id AS id FROM staff WHERE role = ?', [role]);
    } else return fail(res, 400, 'invalid_audience', 'Audience inconnue.');
    const stamp = nowIso();
    for (const r of recipients) {
      await insert('notifications', {
        id: uid('ntf'),
        user_id: r.id,
        audience: 'broadcast',
        kind: 'broadcast',
        title: String(title).slice(0, 160),
        body: body ? String(body).slice(0, 1000) : null,
        link: link ? String(link).slice(0, 200) : null,
        created_at: stamp,
        read_at: null,
      });
    }
    let hook = { sent: false, reason: 'disabled' };
    if (discord) hook = await discordWebhook(`📢 **${String(title).slice(0, 160)}**\n${body ? String(body).slice(0, 800) : ''}`);
    await audit(req.ctx, {
      action: 'notifications.broadcast',
      targetType: 'notifications',
      targetLabel: `${audience}${role ? `:${role}` : ''}`,
      oldValue: null,
      newValue: { title, audience, role, recipients: recipients.length, discord: hook },
      ip: clientIp(req),
    });
    ok(res, { recipients: recipients.length, discord: hook });
  }),
);

// ---------- Outils Owner : régénérer le jeton d'installation / webhook Discord démo ----------
router.post(
  '/settings/owner-setup-token',
  requirePermission('settings.manage'),
  asyncRoute(async (req, res) => {
    if (!requireConfirm(req, res)) return;
    const before = await getSetting('owner_setup_completed', false);
    await setSetting('owner_setup_completed', false, req.ctx.user.id);
    await audit(req.ctx, { action: 'settings.reset_owner_setup', targetType: 'settings', targetLabel: 'owner_setup_completed', oldValue: before, newValue: false, ip: clientIp(req) });
    ok(res, { reset: true, note: 'Le jeton OWNER_SETUP_TOKEN configuré dans les variables d’environnement peut être réutilisé une fois.' });
  }),
);

export default router;
