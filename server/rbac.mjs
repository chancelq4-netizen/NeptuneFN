// RBAC — source de vérité unique pour les rôles et permissions (vérifiés côté serveur).

export const ROLES = ['owner', 'co-owner', 'staff', 'help'];

export const ROLE_RANK = { owner: 4, 'co-owner': 3, staff: 2, help: 1 };

export const ROLE_LABELS = {
  owner: 'OWNER',
  'co-owner': 'CO-OWNER',
  staff: 'STAFF',
  help: 'HELP',
};

export const PERMISSIONS = {
  'dashboard.view': ['owner', 'co-owner', 'staff', 'help'],
  'users.view': ['owner', 'co-owner', 'staff'],
  'users.manage': ['owner', 'co-owner'],
  'users.ban': ['owner', 'co-owner'],
  'team.view': ['owner', 'co-owner'],
  'team.manage': ['owner', 'co-owner'],
  'team.manage_owner': ['owner'],
  'products.view': ['owner', 'co-owner', 'staff'],
  'products.manage': ['owner', 'co-owner'],
  'orders.view': ['owner', 'co-owner', 'staff'],
  'orders.manage': ['owner', 'co-owner', 'staff'],
  'payments.view': ['owner', 'co-owner'],
  'licenses.view': ['owner', 'co-owner', 'staff'],
  'licenses.manage': ['owner', 'co-owner', 'staff'],
  'licenses.revoke': ['owner', 'co-owner', 'staff'],
  'api.manage': ['owner'],
  'tickets.view': ['owner', 'co-owner', 'staff', 'help'],
  'tickets.manage': ['owner', 'co-owner', 'staff', 'help'],
  'tickets.assign': ['owner', 'co-owner', 'staff'],
  'tickets.internal': ['owner', 'co-owner', 'staff', 'help'],
  'bans.view': ['owner', 'co-owner', 'staff'],
  'bans.manage': ['owner', 'co-owner'],
  'maintenance.view': ['owner', 'co-owner', 'staff'],
  'maintenance.manage': ['owner', 'co-owner'],
  'notifications.view': ['owner', 'co-owner', 'staff', 'help'],
  'notifications.manage': ['owner', 'co-owner'],
  'statistics.view': ['owner', 'co-owner'],
  'logs.view': ['owner', 'co-owner'],
  'settings.view': ['owner', 'co-owner'],
  'settings.manage': ['owner'],
};

export function can(role, permission) {
  if (!role) return false;
  return (PERMISSIONS[permission] || []).includes(role);
}

export function permissionsForRole(role) {
  return Object.entries(PERMISSIONS)
    .filter(([, roles]) => roles.includes(role))
    .map(([perm]) => perm);
}

/**
 * Un gestionnaire ne peut agir que sur un rôle strictement inférieur au sien,
 * et seul un OWNER peut manipuler des comptes OWNER.
 */
export function canManageRole(actorRole, targetRole) {
  if (!actorRole || !targetRole) return false;
  if (targetRole === 'owner') return actorRole === 'owner';
  return ROLE_RANK[actorRole] > ROLE_RANK[targetRole];
}

export function canAssignRole(actorRole, role) {
  if (actorRole === 'owner') return ROLES.includes(role);
  if (actorRole === 'co-owner') return role === 'staff' || role === 'help';
  return false;
}

export function rolePermissionsSummary() {
  return ROLES.map((role) => ({ role, label: ROLE_LABELS[role], rank: ROLE_RANK[role], permissions: permissionsForRole(role) }));
}
