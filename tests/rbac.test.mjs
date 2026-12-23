import { test } from 'node:test';
import assert from 'node:assert/strict';
import { can, canAssignRole, canManageRole, permissionsForRole, ROLES } from '../server/rbac.mjs';

test('OWNER dispose de toutes les permissions', () => {
  for (const permission of ['api.manage', 'settings.manage', 'team.manage_owner', 'logs.view', 'tickets.manage', 'licenses.revoke']) {
    assert.equal(can('owner', permission), true, `owner devrait avoir ${permission}`);
  }
});

test('CO-OWNER ne peut pas gérer les clés API ni les paramètres critiques', () => {
  assert.equal(can('co-owner', 'api.manage'), false);
  assert.equal(can('co-owner', 'settings.manage'), false);
  assert.equal(can('co-owner', 'team.manage_owner'), false);
  assert.equal(can('co-owner', 'products.manage'), true);
  assert.equal(can('co-owner', 'users.ban'), true);
  assert.equal(can('co-owner', 'statistics.view'), true);
});

test('STAFF gère commandes, licences et tickets mais pas le personnel', () => {
  assert.equal(can('staff', 'orders.manage'), true);
  assert.equal(can('staff', 'licenses.manage'), true);
  assert.equal(can('staff', 'tickets.manage'), true);
  assert.equal(can('staff', 'team.manage'), false);
  assert.equal(can('staff', 'products.manage'), false);
  assert.equal(can('staff', 'api.manage'), false);
});

test('HELP se limite au support et ne voit ni les utilisateurs ni les réglages', () => {
  assert.equal(can('help', 'tickets.manage'), true);
  assert.equal(can('help', 'tickets.internal'), true);
  assert.equal(can('help', 'users.view'), false);
  assert.equal(can('help', 'bans.view'), false);
  assert.equal(can('help', 'licenses.manage'), false);
});

test('hiérarchie : on ne gère et n’attribue que des rôles strictement inférieurs (Owner protégé)', () => {
  assert.equal(canManageRole('owner', 'owner'), true);
  assert.equal(canManageRole('co-owner', 'owner'), false);
  assert.equal(canManageRole('co-owner', 'co-owner'), false);
  assert.equal(canManageRole('co-owner', 'staff'), true);
  assert.equal(canManageRole('staff', 'help'), true);
  assert.equal(canManageRole('staff', 'staff'), false);
  assert.equal(canManageRole('help', 'help'), false);

  assert.equal(canAssignRole('owner', 'owner'), true);
  assert.equal(canAssignRole('co-owner', 'owner'), false);
  assert.equal(canAssignRole('co-owner', 'staff'), true);
  assert.equal(canAssignRole('staff', 'help'), false);
});

test('rôles inconnus ou absents : aucun accès', () => {
  for (const role of [null, undefined, '', 'root', 'admin']) {
    assert.equal(can(role, 'dashboard.view'), false);
    assert.equal(canManageRole(role, 'help'), false);
  }
  assert.equal(permissionsForRole('owner').length > permissionsForRole('help').length, true);
  assert.equal(ROLES.length, 4);
});
